export type Channel =
  | "paid" | "organic_search" | "social" | "email" | "referral" | "direct";

export interface Touch {
  source: string;
  medium: string;
  channel: Channel;
  campaign?: string;
  content?: string;
  term?: string;
  click_id?: string;
  click_id_type?: string;
  referrer_host?: string;
  attribution_params?: Record<string, string>;
  landing_path: string;
  ts: number;
}

const LAST_COOKIE = "utm_params";
const FIRST_COOKIE = "attr_first";
const MAX_AGE = 60 * 60 * 24 * 30; // 30 hari
const COOKIE_ATTRIBUTION_WINDOW_MS = 60 * 60 * 24 * 7 * 1000; // 7 hari jendela atribusi iklan
const SESSION_TOUCH = "attr_session"; // cara masuk pada kunjungan (tab) ini

const CLICK_IDS: Record<string, string> = {
  gclid: "google",
  ttclid: "tiktok",
  msclkid: "bing",
  fbclid: "meta",
};

const PAID_MEDIUM = /^(cpc|ppc|paid|paid[_-]?social|ads?|cpm|display)$/;

const REFERRER_MAP: Array<[RegExp, string, Channel]> = [
  [/(^|\.)google\.[a-z.]+$/, "google", "organic_search"],
  [/(^|\.)bing\.com$/, "bing", "organic_search"],
  [/(^|\.)duckduckgo\.com$/, "duckduckgo", "organic_search"],
  [/(^|\.)yahoo\.com$/, "yahoo", "organic_search"],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me)$/, "facebook", "social"],
  [/(^|\.)instagram\.com$/, "instagram", "social"],
  [/^t\.co$|(^|\.)(twitter|x)\.com$/, "twitter", "social"],
  [/(^|\.)tiktok\.com$/, "tiktok", "social"],
  [/(^|\.)youtube\.com$/, "youtube", "social"],
  [/(^|\.)linkedin\.com$/, "linkedin", "social"],
  [/(^|\.)whatsapp\.com$/, "whatsapp", "social"],
];

const ANDROID_APPS: Record<string, [string, Channel]> = {
  "com.google.android.googlequicksearchbox": ["google", "organic_search"],
  "com.instagram.android": ["instagram", "social"],
  "com.facebook.katana": ["facebook", "social"],
  "com.whatsapp": ["whatsapp", "social"],
  "com.twitter.android": ["twitter", "social"],
  "com.zhiliaoapp.musically": ["tiktok", "social"],
};

const stripWww = (h: string) => h.replace(/^www\./, "");

function readCookie(name: string): Touch | null {
  const m = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  if (!m) return null;
  try {
    return JSON.parse(decodeURIComponent(m[1]));
  } catch {
    return null;
  }
}

function writeCookie(name: string, touch: Touch) {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie =
    `${name}=${encodeURIComponent(JSON.stringify(touch))}` +
    `; Path=/; Max-Age=${MAX_AGE}; SameSite=Lax${secure}`;
}

function inAppSource(): string | null {
  const ua = navigator.userAgent;
  if (/Instagram/i.test(ua)) return "instagram";
  if (/FBAN|FBAV|FB_IAB/i.test(ua)) return "facebook";
  if (/musical_ly|BytedanceWebview|TikTok/i.test(ua)) return "tiktok";
  return null;
}

function channelFromMedium(medium: string): Channel {
  if (PAID_MEDIUM.test(medium)) return "paid";
  if (/^e-?mail$/.test(medium)) return "email";
  if (/^(social|sm)/.test(medium)) return "social";
  if (/^(organic|seo)/.test(medium)) return "organic_search";
  return "referral";
}

function getAttributionParams(params: URLSearchParams): Record<string, string> {
  const attributionParams: Record<string, string> = {};
  params.forEach((value, key) => {
    const normalizedKey = key.toLowerCase();
    if (
      normalizedKey.startsWith("utm_") ||
      normalizedKey === "source" ||
      normalizedKey === "from" ||
      Object.prototype.hasOwnProperty.call(CLICK_IDS, normalizedKey) ||
      /^(gad_|gclid$|dclid$|gbraid$|wbraid$|li_fat_id$|twclid$)/.test(
        normalizedKey,
      )
    ) {
      attributionParams[normalizedKey] = value.slice(0, 500);
    }
  });
  return attributionParams;
}

function buildTouch(params: URLSearchParams): Touch {
  const get = (k: string) =>
    params.get(k)?.trim().toLowerCase().slice(0, 100) || undefined;

  const base = {
    attribution_params: getAttributionParams(params),
    campaign: get("utm_campaign"),
    content: get("utm_content"),
    term: get("utm_term"),
    landing_path: location.pathname,
    ts: Date.now(),
  };

  const clickKey = Object.keys(CLICK_IDS).find((k) => params.has(k));
  const click = clickKey
    ? { click_id_type: clickKey, click_id: params.get(clickKey)!.slice(0, 150) }
    : {};

  // 1) UTM (prioritas tertinggi)
  const utmSource = get("utm_source");
  if (utmSource) {
    const medium = get("utm_medium") ?? "unknown";
    return { ...base, ...click, source: utmSource, medium, channel: channelFromMedium(medium) };
  }

  // 2) Click ID (fbclid tidak otomatis dianggap paid)
  if (clickKey) {
    const source = CLICK_IDS[clickKey];
    const paid = clickKey !== "fbclid";
    return {
      ...base, ...click, source,
      medium: paid ? "cpc" : "social",
      channel: paid ? "paid" : "social",
    };
  }

  // 3) Referrer
  let host = "";
  let androidPkg = "";
  if (document.referrer) {
    try {
      const u = new URL(document.referrer);
      if (u.protocol === "android-app:") androidPkg = u.hostname;
      else host = stripWww(u.hostname);
    } catch { }
  }

  if (androidPkg && ANDROID_APPS[androidPkg]) {
    const [source, channel] = ANDROID_APPS[androidPkg];
    return { ...base, source, medium: "app", channel };
  }

  const own = stripWww(location.hostname);
  const isInternal = !!host && (host === own || host.endsWith("." + own));
  if (host && !isInternal) {
    for (const [re, source, channel] of REFERRER_MAP) {
      if (re.test(host)) {
        return { ...base, source, medium: "referral", channel, referrer_host: host };
      }
    }
    return { ...base, source: host, medium: "referral", channel: "referral", referrer_host: host };
  }

  // 4) In-app browser tanpa referrer
  const app = inAppSource();
  if (app && !isInternal) {
    return { ...base, source: app, medium: "inapp", channel: "social" };
  }

  // 5) Direct
  return { ...base, source: "direct", medium: "none", channel: "direct" };
}

function hasCampaignSignal(params: URLSearchParams): boolean {
  return ["utm_source", ...Object.keys(CLICK_IDS)].some((k) => params.has(k));
}

function isSameCampaignIdentity(
  a: Record<string, string> | undefined,
  b: Record<string, string> | undefined,
): boolean {
  const filterIdentity = (obj: Record<string, string> | undefined) =>
    Object.entries(obj ?? {}).filter(
      ([k, v]) => Boolean(v) && k !== "from" && k !== "source",
    );
  const entriesA = filterIdentity(a);
  const entriesB = filterIdentity(b);
  if (entriesA.length !== entriesB.length) return false;
  return entriesA.every(([k, v]) => b?.[k] === v);
}

function isValidNonDirectTouch(
  touch: Touch | null,
  maxAgeMs?: number,
): touch is Touch {
  if (!touch || touch.channel === "direct") return false;
  if (!touch.source || touch.source === "direct") return false;
  if (maxAgeMs !== undefined) {
    if (typeof touch.ts !== "number") return false;
    if (Date.now() - touch.ts > maxAgeMs) return false;
  }
  return true;
}

export function initAttribution() {
  const params = new URLSearchParams(location.search);
  const campaignSignal = hasCampaignSignal(params);
  const incomingAttrParams = getAttributionParams(params);

  // Kunjungan (tab) dianggap sudah dievaluasi hanya kalau touch-nya benar-benar tersimpan
  const existingSession = readSessionTouch();
  const firstOfSession = !existingSession;

  // Navigasi internal biasa: jangan evaluasi ulang, cukup merge `from` / `source` jika ada
  if (!campaignSignal && !firstOfSession) {
    if (existingSession && (incomingAttrParams.from || incomingAttrParams.source)) {
      const merged = { ...(existingSession.attribution_params ?? {}) };
      if (incomingAttrParams.from) merged.from = incomingAttrParams.from;
      if (incomingAttrParams.source && !merged.source) merged.source = incomingAttrParams.source;
      existingSession.attribution_params = merged;
      try {
        sessionStorage.setItem(SESSION_TOUCH, JSON.stringify(existingSession));
      } catch { }
      if (isValidNonDirectTouch(existingSession)) {
        writeCookie(LAST_COOKIE, existingSession);
      }
    }
    return;
  }

  // Jika URL membawa UTM/click_id yang sama persis dengan session aktif (misal terbawa di URL form),
  // jangan timpa session/cookie agar landing_path dan timestamp klik iklan asli tetap terjaga.
  if (
    campaignSignal &&
    isValidNonDirectTouch(existingSession) &&
    isSameCampaignIdentity(existingSession.attribution_params, incomingAttrParams)
  ) {
    const merged = { ...(existingSession.attribution_params ?? {}) };
    let changed = false;
    if (incomingAttrParams.from && merged.from !== incomingAttrParams.from) {
      merged.from = incomingAttrParams.from;
      changed = true;
    }
    if (incomingAttrParams.source && !merged.source) {
      merged.source = incomingAttrParams.source;
      changed = true;
    }
    if (changed) {
      existingSession.attribution_params = merged;
      try {
        sessionStorage.setItem(SESSION_TOUCH, JSON.stringify(existingSession));
      } catch { }
      writeCookie(LAST_COOKIE, existingSession);
    }
    return;
  }

  const touch = buildTouch(params);

  // Cara masuk pada kunjungan (tab) ini. Boleh "direct".
  try {
    sessionStorage.setItem(SESSION_TOUCH, JSON.stringify(touch));
  } catch { }

  const first = readCookie(FIRST_COOKIE);
  const last = readCookie(LAST_COOKIE);

  if (touch.channel === "direct") {
    // direct tidak boleh menimpa sumber yang sudah ada
    if (!first) writeCookie(FIRST_COOKIE, touch);
    if (!last) writeCookie(LAST_COOKIE, touch);
    return;
  }

  writeCookie(LAST_COOKIE, touch);
  if (!first || first.channel === "direct") writeCookie(FIRST_COOKIE, touch);

  (window as any).dataLayer = (window as any).dataLayer || [];
  (window as any).dataLayer.push({ event: "traffic_source", ...touch });
}

// ── Dipakai saat submit transaksi ───────────────────────────────────────────
function readSessionTouch(): Touch | null {
  try {
    const raw = sessionStorage.getItem(SESSION_TOUCH);
    return raw ? (JSON.parse(raw) as Touch) : null;
  } catch {
    return null;
  }
}

function addTouchFields(
  out: Record<string, string>,
  prefix: string,
  t: Touch | null,
) {
  if (!t) return;
  const fields: Array<[string, string | undefined]> = [
    ["source", t.source],
    ["medium", t.medium],
    ["channel", t.channel],
    ["campaign", t.campaign],
    ["content", t.content],
    ["term", t.term],
    ["referrer_host", t.referrer_host],
    ["landing_path", t.landing_path],
  ];
  for (const [key, value] of fields) {
    if (value) out[`${prefix}${key}`] = value;
  }
}

export type AttributionOrigin = "session" | "cookie" | "url" | "none";

function resolveAttribution(): { touch: Touch | null; from: AttributionOrigin } {
  const currentParams = new URLSearchParams(location.search);
  const urlHasSignal = hasCampaignSignal(currentParams);

  // 1. Cek sessionStorage.attr_session (jika non-direct)
  const sessionTouch = readSessionTouch();
  if (isValidNonDirectTouch(sessionTouch)) {
    const from: AttributionOrigin =
      urlHasSignal && sessionTouch.landing_path === location.pathname
        ? "url"
        : "session";
    return { touch: sessionTouch, from };
  }

  // 2. Jika session kosong/direct namun URL saat ini membawa sinyal kampanye (misal "Buka di Chrome")
  if (urlHasSignal) {
    return { touch: buildTouch(currentParams), from: "url" };
  }

  // 3. Fallback ke cookie utm_params (non-direct, umur <= 7 hari dari waktu klik iklan)
  const cookieTouch = readCookie(LAST_COOKIE);
  if (isValidNonDirectTouch(cookieTouch, COOKIE_ATTRIBUTION_WINDOW_MS)) {
    return { touch: cookieTouch, from: "cookie" };
  }

  // 4. Direct
  return { touch: null, from: "none" };
}

export function appendAttributionToUrl(targetUrl: string): string {
  if (typeof window === "undefined") return targetUrl;

  const { touch, from } = resolveAttribution();
  if (from === "none" || !touch) return targetUrl;

  const attrParams = touch.attribution_params ?? {};
  if (Object.keys(attrParams).length === 0) return targetUrl;

  try {
    const isAbsolute = /^https?:\/\//i.test(targetUrl);
    const url = new URL(targetUrl, window.location.origin);

    Object.entries(attrParams).forEach(([key, value]) => {
      if (value && !url.searchParams.has(key)) {
        url.searchParams.set(key, value);
      }
    });

    if (isAbsolute) return url.toString();
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return targetUrl;
  }
}

export function syncAttributionToCurrentUrl(): void {
  if (typeof window === "undefined") return;
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  const updated = appendAttributionToUrl(current);
  if (updated !== current) {
    window.history.replaceState(null, "", updated);
  }
}

export function getAttribution(): { source: string; parameter_detail: string } {
  if (typeof window === "undefined") {
    return { source: "direct", parameter_detail: "" };
  }

  const { touch, from } = resolveAttribution();
  const urlFrom = new URLSearchParams(window.location.search).get("from")?.trim().slice(0, 100);

  if (from === "none" || !touch) {
    if (urlFrom) {
      const sp = new URLSearchParams();
      sp.append("from", urlFrom);
      sp.append("attr_from", "direct");
      return { source: "direct", parameter_detail: sp.toString() };
    }
    return { source: "direct", parameter_detail: "" };
  }

  const source = touch.source || "direct";

  // Parameter mentah (utm_*, gclid, fbclid, source, from, dst)
  const params = touch.attribution_params ?? {};
  const searchParams = new URLSearchParams();

  // Masukkan query parameter sesuai urutan / yang tersedia
  Object.entries(params).forEach(([k, v]) => {
    if (v) searchParams.append(k, v);
  });

  if (urlFrom && !searchParams.has("from")) {
    searchParams.append("from", urlFrom);
  }

  // Penanda asal atribusi di paling akhir
  searchParams.append("attr_from", from);

  return {
    source,
    parameter_detail: searchParams.toString(),
  };
}
# Dokumentasi Tracking Iklan & Atribusi Donasi

Dokumentasi ini menjelaskan alur lengkap tracking iklan pada proyek **new_donasi-astro**, mulai dari parameter UTM saat pengguna mendarat, event **Google Tag Manager (GTM)** & **Meta Pixel**, penyimpanan sesi/cookie atribusi, hingga payload `source` dan `parameter_detail` yang dikirim ke server saat transaksi dibuat.

---

## 1. Alur End-to-End Tracking

```mermaid
flowchart LR
  A["Klik Iklan / URL<br/>(?utm_source, fbclid, gclid, dll)"] --> B["Landing Page / Halaman Program<br/>(MainLayout.astro)"]
  B -->|"initAttribution()"| C["Simpan Touch:<br/>sessionStorage (attr_session)<br/>Cookie (utm_params, attr_first)"]
  B -->|"CTA / Lanjut Donasi<br/>(appendAttributionToUrl)"| D["Pilih Nominal<br/>(/donasi/nominal/[slug]?id=...&from=...)"]
  D -->|"Lanjut ke Form"| E["Form Donasi<br/>(/donasi/form/[slug])<br/>Event: AddToCart"]
  E -->|"getAttribution() + Submit"| F["POST /api/transactions<br/>(source, parameter_detail, reff_code, leads)"]
  F -->|"Forward ke Backend"| G["Backend /transactions"]
  E -->|"Redirect"| H["Halaman Invoice<br/>(/invoice/[slug])<br/>Event: InitiateCheckout & purchase"]
```

---

## 2. Google Tag Manager (GTM) & Meta Pixel

Semua script tracking utama dimuat satu kali di [MainLayout.astro](file:///Users/digibiz/Documents/Project%20Web/new_donasi-astro/src/layouts/MainLayout.astro) (termasuk untuk halaman custom LP seperti [utsman.astro](file:///Users/digibiz/Documents/Project%20Web/new_donasi-astro/src/pages/lp/utsman.astro) agar tidak terjadi *double init*).

### Konfigurasi Container & Pixel
| Platform | ID | Lokasi |
|---|---|---|
| **GTM 1** | `GTM-MRG9WCSJ` | `src/layouts/MainLayout.astro` |
| **GTM 2** | `GTM-WN8KVZ4` | `src/layouts/MainLayout.astro` |
| **Meta Pixel** | `1819072569103407` | `src/layouts/MainLayout.astro` |

> [!IMPORTANT]
> Halaman custom (seperti `/lp/utsman`) **tidak boleh** memanggil `fbq("init", ...)` lagi di dalam halaman karena sudah diinisialisasi oleh `MainLayout.astro`.

### Daftar Event yang Dikirim
Helper event berada di [tracking.ts](file:///Users/digibiz/Documents/Project%20Web/new_donasi-astro/src/lib/tracking.ts) dan [MainLayout.astro](file:///Users/digibiz/Documents/Project%20Web/new_donasi-astro/src/layouts/MainLayout.astro):

| Event | Platform | Kapan Dipicu | Payload / Keterangan |
|---|---|---|---|
| `PageView` / `page_view` | Meta Pixel & GTM (`dataLayer`) | Setiap load halaman & navigasi `astro:page-load` | `page_path`, `page_title` (untuk `dataLayer`) |
| `traffic_source` | GTM (`dataLayer`) | Saat `initAttribution()` mencatat touch non-direct baru | Seluruh objek `Touch` (`source`, `medium`, `channel`, `campaign`, `landing_path`, dll.) |
| `AddToCart` | Meta Pixel | Saat halaman `donasi/form/[slug].astro` dimuat (`trackAddToCart()`) | Tanpa payload tambahan |
| `InitiateCheckout` | GTM (`dataLayer`) & Meta Pixel | Saat halaman `invoice/[slug].astro` dimuat (`trackBeginCheckout()`) | `{ currency: "IDR", value, item_id: slug }` (+ `content_type: "product"` di Meta) |
| `purchase` | GTM (`dataLayer`) | Saat halaman `invoice/[slug].astro` dimuat (`trackPurchase()`) | `{ currency: "IDR", value, transaction_id: invoice }` *(Meta `Purchase` saat ini dikomentari di `tracking.ts`)* |

---

## 3. Sistem Atribusi UTM & Parameter URL (`src/lib/attribution.ts`)

Logika atribusi dikelola terpusat di [attribution.ts](file:///Users/digibiz/Documents/Project%20Web/new_donasi-astro/src/lib/attribution.ts) melalui `initAttribution()` (dijalankan otomatis di `MainLayout.astro`).

### A. Parameter yang Ditangkap (`getAttributionParams`)
Hanya parameter berikut yang disimpan ke `touch.attribution_params` (maks. 500 karakter per nilai):
- Semua parameter berawalan `utm_*` (`utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`, dll.)
- `source`
- `from` (misal `lp-utsman-v1`, `detail3`, `detail2`)
- Click ID: `fbclid` (meta), `gclid` (google), `ttclid` (tiktok), `msclkid` (bing), `gad_*`, `dclid`, `gbraid`, `wbraid`, `li_fat_id`, `twclid`

### B. Penyimpanan (Session & Cookie)
| Storage / Cookie | Masa Berlaku | Fungsi |
|---|---|---|
| `sessionStorage` (`attr_session`) | Selama tab browser terbuka | Sumber masuk pada sesi kunjungan saat ini (boleh bernilai `direct`) |
| Cookie `utm_params` | Max-Age 30 hari (jendela fallback atribusi iklan **7 hari**) | Menyimpan touch non-direct terakhir (tidak tertimpa oleh kunjungan `direct`) |
| Cookie `attr_first` | Max-Age 30 hari | Menyimpan touch pertama pengguna |

### C. Urutan Prioritas Resolusi (`resolveAttribution`)
Saat transaksi akan dikirim atau URL dibangun, sistem menentukan sumber atribusi dengan urutan:
1. **`session`** (`attr_from=session`): Jika `attr_session` berisi touch non-direct yang valid.
2. **`url`** (`attr_from=url`): Jika session kosong/`direct`, tetapi URL saat ini membawa sinyal kampanye (`utm_source` atau click ID).
3. **`cookie`** (`attr_from=cookie`): Fallback ke cookie `utm_params` selama touch non-direct tersebut berumur `<= 7 hari` (`604.800.000 ms`) dari waktu klik iklan (`touch.ts`).
4. **`none`**: Tidak ada sinyal iklan/referral (`source = "direct"`).

### D. Perlakuan Khusus LP Custom (`/lp/utsman`)
- Pada [utsman.astro](file:///Users/digibiz/Documents/Project%20Web/new_donasi-astro/src/pages/lp/utsman.astro), ke-7 tombol CTA (`[data-cta]`) mengarah ke `/donasi/nominal/utsmanproject?id=98&from=lp-utsman-v1`.
- Script di LP otomatis meneruskan semua query parameter dari URL pengunjung ke link CTA dan menambahkan `source=ads` jika belum ada parameter `source`.
- Saat pengunjung berpindah dari `/lp/utsman?utm_source=fb&...` ke `/donasi/nominal/utsmanproject?id=98&from=lp-utsman-v1&...`, `initAttribution()` menggunakan `isSameCampaignIdentity()` agar `from` dan `source` **di-merge** ke `sessionStorage` & cookie tanpa menimpa `landing_path` (`/lp/utsman`) dan `ts` klik iklan asli.

---

## 4. Data yang Dikirim ke Server (`source` & `parameter_detail`)

Saat pengguna menekan tombol bayar di [donasi/form/[slug].astro](file:///Users/digibiz/Documents/Project%20Web/new_donasi-astro/src/pages/donasi/form/%5Bslug%5D.astro) atau [infak.astro](file:///Users/digibiz/Documents/Project%20Web/new_donasi-astro/src/pages/infak.astro), frontend memanggil `getAttribution()` dari [attribution.ts](file:///Users/digibiz/Documents/Project%20Web/new_donasi-astro/src/lib/attribution.ts) yang menghasilkan `{ source, parameter_detail }`.

### Struktur Payload ke `POST /api/transactions`
Route [api/transactions.ts](file:///Users/digibiz/Documents/Project%20Web/new_donasi-astro/src/pages/api/transactions.ts) meneruskan JSON payload ke `${baseUrl}/transactions` (dengan fallback cookie `reff_code` dan `leads` 12 jam jika ada):

```json
{
  "type": "donation",
  "program_type": "infaq",
  "items": [98],
  "total": [100000],
  "payment_method_id": 1,
  "name": "Hamba Allah",
  "phone": "08123456789",
  "status": "Pending",
  "source": "fb",
  "parameter_detail": "utm_source=fb&utm_term=123_A&fbclid=ABC&source=ads&from=lp-utsman-v1&attr_from=session"
}
```

### Contoh Hasil `source` & `parameter_detail` per Skenario

| Skenario Kunjungan | `source` | `parameter_detail` |
|---|---|---|
| **Iklan Meta → `/lp/utsman?utm_source=fb&utm_term=123_A&fbclid=ABC` → CTA → Form** | `"fb"` | `utm_source=fb&utm_term=123_A&fbclid=ABC&source=ads&from=lp-utsman-v1&attr_from=session` |
| **Iklan Meta → `/detail3/utsmanproject?utm_source=fb` → Nominal → Form** | `"fb"` | `utm_source=fb&from=detail3&attr_from=session` |
| **Klik iklan hari ke-1 (tutup tab), lalu balik lagi hari ke-3 (≤ 7 hari) via `/lp/utsman`** | `"fb"` *(dari cookie)* | `utm_source=fb&...&source=ads&from=lp-utsman-v1&attr_from=cookie` |
| **Traffic Direct (tanpa UTM/cookie) → `/lp/utsman` → CTA → Form** | `"direct"` | `from=lp-utsman-v1&attr_from=direct` |
| **Traffic Direct → langsung ke `/infak` (tanpa `?from=`)** | `"direct"` | *(field `parameter_detail` tidak dikirim karena kosong `""`)* |

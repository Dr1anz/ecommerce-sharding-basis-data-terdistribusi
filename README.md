# E-Commerce Terdistribusi — Sharding PostgreSQL 3 Shard

Aplikasi web e-commerce berbasis database terdistribusi: **Node.js (Express)** sebagai router shard dan dashboard web, **PostgreSQL 16** pada **3 shard** via **Docker Compose**, query scatter-gather, agregasi lintas shard, transaksi lintas shard pola **Saga** dengan kompensasi, pengujian kegagalan node, analisis CAP/PACELC, dan benchmark **autocannon** konfigurasi 1/2/3 shard.

![Dashboard web](docs/dashboard.png)

| | |
|---|---|
| Nama | ADRIANA SYAHBAN |
| NIM | 2330511027 |
| Kelas | TI-7A |
| Mata kuliah | Basis Data Terdistribusi |
| Program studi | Teknik Informatika, Universitas Muhammadiyah Sukabumi |

## Mulai cepat (3 shard)

Prasyarat: Docker Desktop (backend WSL 2 di Windows) dan Node.js untuk benchmark.

```powershell
$env:SHARD_COUNT = "3"
docker compose --profile three up --build
```

Lalu buka dashboard di **http://localhost:3000**. Seed data deterministik berjalan otomatis: 3.000 pelanggan, 200 produk, 6.000 order. Tidak perlu membuat `.env`, tidak perlu `npm install` manual, dan tidak perlu menyiapkan data benchmark terpisah.

## Hasil benchmark (autocannon -c 20 -d 15, data identik)

| Shard | Endpoint | Requests/sec | Latensi rata-rata (ms) | Latensi p99 (ms) |
|---|---|---:|---:|---:|
| 1 | /customers/7 | 3.481,74 | 5,24 | 11 |
| 1 | /customers | 203,14 | 97,77 | 155 |
| 1 | /products | 1.484,27 | 12,98 | 24 |
| 2 | /customers/7 | 2.900,54 | 6,40 | 19 |
| 2 | /customers | 197,40 | 100,59 | 158 |
| 2 | /products | 1.458,80 | 13,21 | 24 |
| 3 | /customers/7 | 3.578,60 | 5,09 | 10 |
| 3 | /customers | 198,67 | 100,01 | 159 |
| 3 | /products | 1.575,20 | 12,20 | 21 |

Berkas mentahnya: [`results/benchmark.csv`](results/benchmark.csv). Analisis lengkap ada di laporan pada folder `laporan/` (Word dan PDF).

## Peta syarat tugas

| Syarat | Bukti di repo ini |
|---|---|
| Minimal 3 shard via Docker Compose | `docker-compose.yml` (app + shard1/shard2/shard3, profile 1/2/3 shard) |
| Fragmentasi dan alokasi terjustifikasi | Tabel strategi di bawah dan laporan bab 3 |
| Query satu shard + scatter-gather + agregasi | `GET /customers/:id`, `GET /customers`, `GET /reports/revenue-by-region`, tampil di dashboard |
| Transaksi lintas shard + penanganan kegagalan | Saga checkout `POST /checkout` + simulasi kegagalan dan kompensasi di dashboard |
| Pengujian kegagalan node + CAP/PACELC | `scripts/test-failure.ps1`, laporan bab 6 dan 7 |
| Benchmark autocannon 1/2/3 shard | `scripts/benchmark.ps1`, `results/benchmark.csv`, laporan bab 8 |

---

## Arsitektur

```
                ┌─────────────┐
   HTTP :3000   │  app        │  routing berdasarkan kunci shard
  ─────────────►│  (Express)  │
                └──┬───┬───┬──┘
                   │   │   │
              ┌────▼┐┌─▼───┐┌▼────┐
              │shard1││shard2││shard3│   PostgreSQL 16
              └─────┘└─────┘└─────┘
   host port:  5433   5434   5435  (untuk inspeksi manual)
```

## Strategi fragmentasi dan alokasi

| Tabel | Strategi | Kunci shard | Justifikasi |
|---|---|---|---|
| `customers` | Horizontal sharding | `customer_id mod SHARD_COUNT` | Data pelanggan tumbuh besar dan query terbanyak per pelanggan; distribusi merata karena id berurutan |
| `orders` | Horizontal sharding | `customer_id` pemiliknya | Order selalu diakses bersama pelanggannya, jadi satu shard dengan `customers` (join lokal, tanpa join lintas shard) |
| `order_items` | Horizontal sharding | mengikuti order/customer | Sama seperti `orders` |
| `payments` | Horizontal sharding | `customer_id` | Riwayat pembayaran per pelanggan |
| `inventory` | Horizontal sharding | `product_id mod SHARD_COUNT` | Stok adalah titik kontensi; memisahkannya dari shard pelanggan membuat checkout benar-benar transaksi lintas shard |
| `products` | **Replikasi penuh** ke semua shard | — | Katalog kecil (200 baris), sangat sering dibaca, jarang berubah; replikasi membuat baca produk selalu lokal dan tetap jalan saat satu shard mati |

Contoh routing pada 3 shard: customer 7 → `7 mod 3 = 1` → **shard2**. Inventory produk 11 → `11 mod 3 = 2` → **shard3**. Checkout customer 7 membeli produk 11 karena itu menyentuh dua shard.

## Cara menjalankan (Windows 11 + Docker Desktop)

### 1. Install Docker Desktop

1. Download **Docker Desktop for Windows** dari <https://www.docker.com/products/docker-desktop/> lalu install.
2. Saat instalasi, pastikan opsi **WSL 2** tercentang. Restart laptop bila diminta.
3. Buka Docker Desktop dan tunggu sampai statusnya **running** (ikon paus di system tray berhenti beranimasi).
4. Buka **PowerShell**, verifikasi:

```powershell
docker --version
docker compose version
node -v   # Node.js hanya perlu untuk autocannon (benchmark), bukan untuk menjalankan aplikasi
```

> RAM laptop 32 GB lebih dari cukup. Tutup aplikasi berat lain sebelum benchmark agar angka latensi bersih, dan pastikan virtualization aktif (di laptop ini sudah aktif).

### 2. Jalankan aplikasi (3 shard)

Dari folder proyek ini di PowerShell:

```powershell
$env:SHARD_COUNT = "3"
docker compose --profile three up --build
```

Tunggu sampai muncul log `Seed selesai: 3000 customers, 200 products (replikasi), 6000 orders, tersebar di 3 shard.` dan `Aplikasi berjalan di http://localhost:3000 (3 shard)`. Seed berjalan otomatis dan deterministik setiap aplikasi start (data total selalu sama; distribusinya mengikuti jumlah shard), jadi perbandingan benchmark antar konfigurasi adil.

> Catatan: karena seed ulang setiap start, data hasil checkout demo akan hilang saat aplikasi di-restart. Ini disengaja untuk keperluan praktikum/benchmark.

### 3. Buka dashboard web

Buka **http://localhost:3000** di browser. Dashboard menampilkan status tiap shard (diperbarui otomatis), pendapatan per wilayah (agregasi lintas shard), daftar pelanggan hasil scatter-gather, katalog produk dari replika, pencarian pelanggan satu shard, dan form checkout Saga lengkap dengan pilihan simulasi kegagalan pembayaran/stok beserta langkah kompensasinya.

### 4. Coba endpoint

Di jendela PowerShell lain:

```powershell
# Status semua shard
curl.exe http://localhost:3000/health

# Query SATU shard (customer 7 -> shard2 pada konfigurasi 3 shard)
curl.exe http://localhost:3000/customers/7

# SCATTER-GATHER ke semua shard, hasil digabung dan diurutkan
curl.exe "http://localhost:3000/customers?limit=5"
curl.exe http://localhost:3000/customers

# Tabel replika products
curl.exe http://localhost:3000/products

# Agregasi lintas shard: total pendapatan per wilayah
curl.exe http://localhost:3000/reports/revenue-by-region

# Checkout lintas shard (Saga): customer 7 di shard2, stok produk 11 di shard3
curl.exe -X POST -H "Content-Type: application/json" -d '{\"customer_id\":7,\"product_id\":11,\"qty\":1}' http://localhost:3000/checkout

# Simulasi kegagalan pembayaran -> kompensasi: stok dikembalikan, order CANCELLED
curl.exe -X POST -H "Content-Type: application/json" -H "X-Simulate-Failure: payment" -d '{\"customer_id\":7,\"product_id\":11,\"qty\":1}' http://localhost:3000/checkout

# Simulasi kegagalan reservasi stok -> order dibatalkan
curl.exe -X POST -H "Content-Type: application/json" -H "X-Simulate-Failure: stock" -d '{\"customer_id\":7,\"product_id\":11,\"qty\":1}' http://localhost:3000/checkout
```

### 5. Mengganti jumlah shard (1 / 2 / 3)

Selalu bersihkan volume dulu agar distribusi data sesuai konfigurasi baru:

```powershell
# --- 1 shard ---
docker compose --profile three down -v
$env:SHARD_COUNT = "1"
docker compose up --build

# --- 2 shard ---
docker compose --profile three down -v
$env:SHARD_COUNT = "2"
docker compose --profile two up --build

# --- 3 shard ---
docker compose --profile three down -v
$env:SHARD_COUNT = "3"
docker compose --profile three up --build
```

Penting: nilai `SHARD_COUNT` harus sama dengan profile yang dipakai (1 = tanpa profile, 2 = `--profile two`, 3 = `--profile three`), karena aplikasi memakai `SHARD_COUNT` untuk routing.

### 6. Benchmark autocannon

Untuk tiap konfigurasi (1, 2, lalu 3 shard), setelah aplikasi jalan dan seed selesai, jalankan perintah persis dari dosen:

```powershell
npx autocannon -c 20 -d 15 http://localhost:3000/customers/7
npx autocannon -c 20 -d 15 http://localhost:3000/customers
npx autocannon -c 20 -d 15 http://localhost:3000/products
```

Atau pakai skrip yang otomatis mencatat requests/sec, latensi rata-rata, dan p99 ke `results\benchmark.csv`:

```powershell
.\scripts\benchmark.ps1 -Shards 3
# ganti konfigurasi ke 2 shard (langkah 4), lalu:
.\scripts\benchmark.ps1 -Shards 2
# ganti konfigurasi ke 1 shard, lalu:
.\scripts\benchmark.ps1 -Shards 1
```

Tips agar angka bermakna: tutup aplikasi berat, jangan jalankan benchmark bersamaan dengan proses lain, dan bila perlu ulangi tiap skenario 2–3 kali lalu ambil nilai tengahnya. Salin angka dari `results\benchmark.csv` ke tabel hasil benchmark di laporan.

### 7. Uji kegagalan node

Pada konfigurasi 3 shard:

```powershell
.\scripts\test-failure.ps1
```

Skrip itu mematikan `shard2` (`docker compose stop shard2`), menguji semua endpoint, lalu menyalakannya lagi. Perilaku yang diharapkan:

| Endpoint | Saat shard2 mati |
|---|---|
| `GET /health` | `status: degraded`, shard2 `down` |
| `GET /customers/7` (milik shard2) | **503**, shard pemilik tidak terjangkau |
| `GET /customers/8` (milik shard3) | tetap **200** |
| `GET /customers` | **partial result**: data shard1+shard3, `partial: true`, `shards_failed: ["shard2"]` |
| `GET /products` | tetap **200** dari replika shard lain |
| `GET /reports/revenue-by-region` | agregasi **partial** tanpa shard2 |
| `POST /checkout` customer 7 | gagal bersih (503), tidak ada order menggantung |
| `POST /checkout` menyentuh inventory di shard mati | gagal + kompensasi (order dibatalkan) |

Manualnya:

```powershell
docker compose --profile three stop shard2
curl.exe http://localhost:3000/health
docker compose --profile three start shard2
```

### 8. Menghentikan

```powershell
docker compose --profile three down      # stop, data tetap ada di volume
docker compose --profile three down -v   # stop + hapus volume (data bersih)
```

## Endpoint

| Method & path | Jenis query | Keterangan |
|---|---|---|
| `GET /health` | — | Status tiap shard (`ok`/`degraded`) |
| `GET /customers/:id` | Satu shard | Routing `id mod SHARD_COUNT` |
| `GET /customers` | Scatter-gather | Gabung semua shard, urut id; `?limit=` opsional; partial bila ada shard mati |
| `GET /products` | Replika | Dibaca dari shard sehat pertama |
| `GET /reports/revenue-by-region` | Agregasi lintas shard | `SUM`/`COUNT` per shard digabung per wilayah |
| `POST /checkout` | Saga lintas shard | Body `{customer_id, product_id, qty}`; header opsional `X-Simulate-Failure: payment\|stock`, `Idempotency-Key` |

## Transaksi lintas shard: Saga checkout

1. **create_order** (shard customer): insert order `PENDING` + order item.
2. **reserve_stock** (shard inventory produk, bisa berbeda): kurangi stok secara atomik (`UPDATE ... WHERE stock >= qty`).
3. **payment** (shard customer): insert pembayaran `PAID`, order menjadi `COMPLETED`.

Bila langkah mana pun gagal, kompensasi dijalankan terbalik: stok dikembalikan, order menjadi `CANCELLED`, pembayaran gagal dicatat `FAILED`. Setiap langkah dicatat di tabel `saga_log` pada shard customer dan dikembalikan di respons JSON. Saga dipilih dibanding 2PC karena tidak mengunci baris lintas node selama transaksi berjalan (latensi dan ketersediaan lebih baik), dengan konsekuensi konsistensi bersifat *eventual* dan kompensasi harus dirancang eksplisit.

## Struktur proyek

```
ecommerce-sharding/
├── docker-compose.yml      # app + shard1/2/3 (profile two/three)
├── Dockerfile
├── package.json
├── src/
│   ├── index.js            # entry point: init skema + seed + listen
│   ├── app.js              # semua endpoint + Saga checkout
│   ├── dashboard.html      # dashboard web di http://localhost:3000
│   ├── db.js               # pool PostgreSQL per shard + skema
│   ├── seed.js             # seed deterministik 3000 customer/200 produk/6000 order
│   ├── sharding.js         # fungsi routing kunci shard
│   └── saga.js             # orkestrator Saga + kompensasi
├── test/                   # unit test routing, saga, endpoint (mock pool)
├── scripts/
│   ├── benchmark.ps1/.sh    # autocannon -> results/benchmark.csv
│   └── test-failure.ps1/.sh# uji kegagalan node
├── laporan/                # laporan Word + PDF + naskah presentasi YouTube
└── results/benchmark.csv   # hasil benchmark asli 1/2/3 shard (autocannon -c 20 -d 15)
```

## Menjalankan test (tanpa Docker)

```powershell
npm install
npm test
```

## Keputusan desain

- **Hash/modulo, bukan range**: id berurutan membuat `id mod n` membagi data persis merata (3000 customer → 1000/1000/1000 pada 3 shard) dan routing cukup dihitung, tanpa tabel direktori. Kelemahannya: menambah shard mengubah pemetaan hampir semua kunci (perlu rebalancing) — diterima untuk skala tugas ini dan dibahas di laporan.
- **Aplikasi sebagai router**: tidak ada middleware sharding khusus; logika routing eksplisit di aplikasi sehingga mudah dijelaskan dan diuji.
- **Partial result, bukan gagal total**: scatter-gather dan agregasi mengembalikan data shard yang sehat dengan penanda `partial`, memilih ketersediaan (AP) untuk baca daftar/laporan, sedangkan checkout memilih konsistensi (gagal bersih + kompensasi). Analisis CAP/PACELC per fitur ada di laporan.

## Deklarasi bantuan AI

AI digunakan sebagai alat bantu dalam pengembangan kode, pemeriksaan eksperimen, dan penyusunan dokumentasi. Hasil numerik benchmark diperoleh dari eksekusi di perangkat mahasiswa, dan mahasiswa bertanggung jawab memahami kode serta hasilnya.

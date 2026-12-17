# Naskah Presentasi YouTube — E-Commerce Sharding (versi dashboard)

ADRIANA SYAHBAN · NIM 2330511027 · TI-7A · Basis Data Terdistribusi
Target durasi: ±9–10 menit. Rekam layar: dashboard di browser + PowerShell + repositori GitHub + laporan.
Siapkan sebelum rekam: Docker Desktop jalan, aplikasi 3 shard sudah `up`, dashboard http://localhost:3000 terbuka, laporan terbuka di halaman benchmark, halaman repositori GitHub siap ditampilkan.

Catatan: semua angka di naskah ini angka asli dari laptop Drian tanggal 17 Desember 2026 (benchmark autocannon dan tampilan dashboard), bukan contoh.

---

## 1 — Pembuka (0:00–0:30)
**Tampil:** dashboard http://localhost:3000, nama dan NIM terlihat di atas.
**Ucap:** "Assalamu'alaikum, saya Adriana Syahban, NIM 2330511027, kelas TI-7A. Pada video ini saya mempresentasikan tugas Basis Data Terdistribusi: aplikasi web e-commerce dengan PostgreSQL yang di-shard menjadi tiga node menggunakan Docker Compose, lengkap dengan query scatter-gather, agregasi lintas shard, transaksi lintas shard memakai Saga, pengujian kegagalan node, dan benchmark autocannon."

## 2 — Arsitektur dan fragmentasi (0:30–2:00)
**Tampil:** tiga kartu shard1, shard2, shard3 status `up` di dashboard, lalu kartu ringkasan.
**Ucap:** "Arsitekturnya satu aplikasi Node.js sebagai router, dan tiga shard PostgreSQL, semuanya dijalankan dengan satu perintah Docker Compose. Datanya 3.000 pelanggan, 200 produk, 6.000 order, total pendapatan sekitar 2,73 miliar rupiah. Customers, orders, order_items, dan payments di-shard berdasarkan customer_id modulo jumlah shard, supaya data satu pelanggan dan order-nya selalu satu shard dan join-nya lokal. Inventory di-shard berdasarkan product_id, supaya checkout benar-benar lintas shard. Products direplikasi ke semua shard karena katalognya kecil, sering dibaca, jarang berubah. Contohnya pelanggan 7 ada di shard2, stok produk 11 ada di shard3. Distribusinya merata: 3.000 pelanggan terbagi tepat 1.000 per shard."

## 3 — Demo query dari dashboard (2:00–3:45)
**Tampil:** panel Cari Pelanggan, grafik Pendapatan per Wilayah, tabel Pelanggan dari Semua Shard, Katalog Produk. Setiap panel ada label jenis querynya, tunjuk labelnya satu-satu.
**Ucap:** "Pencarian pelanggan ini query satu shard: aplikasi menghitung 7 mod 3 sama dengan 1, jadi langsung ke shard2 tanpa mengganggu shard lain. Grafik pendapatan per wilayah adalah agregasi lintas shard: SUM dan COUNT dihitung di tiap shard, hasilnya digabung di aplikasi. Tabel pelanggan adalah scatter-gather: query paralel ke semua shard lalu digabung dan diurutkan. Katalog produk dibaca dari replika lokal, jadi tidak perlu scatter-gather."

## 4 — Demo Saga checkout dan kompensasi (3:45–5:30)
**Tampil:** form Checkout Lintas Shard di bagian bawah dashboard.
**Lakukan:** biarkan isian bawaan pelanggan 7, produk 11, qty 1, simulasi "tidak ada", klik Checkout. Lalu ubah simulasi jadi "pembayaran gagal", klik Checkout lagi.
**Ucap:** "Checkout ini lintas shard: order dibuat di shard2, stok dikurangi di shard3, pembayaran dicatat kembali di shard2. Tiga langkah hijau ini adalah Saga: create_order, reserve_stock, payment, statusnya COMPLETED dan cross_shard true. Sekarang saya simulasikan pembayaran gagal: payment merah FAILED, lalu dua langkah kuning COMPENSATED, artinya stok dikembalikan dan order dibatalkan, statusnya CANCELLED. Jadi tidak ada stok yang hilang dan tidak ada order menggantung. Saga dipilih dibanding 2PC karena tidak mengunci baris lintas node, dengan konsekuensi konsistensi eventual dan kompensasi yang eksplisit."

## 5 — Demo kegagalan node (5:30–7:00)
**Tampil:** PowerShell di samping dashboard. Kartu status shard di dashboard diperbarui otomatis tiap 5 detik, jadi perubahan shard2 kelihatan langsung.
```powershell
docker compose --profile three stop shard2
```
Tunggu kartu shard2 di dashboard berubah jadi down, lalu:
```powershell
curl.exe http://localhost:3000/health
curl.exe http://localhost:3000/customers/7
curl.exe http://localhost:3000/customers/8
curl.exe "http://localhost:3000/customers?limit=5"
(Invoke-RestMethod http://localhost:3000/products).data.Count
docker compose --profile three start shard2
```
**Ucap:** "Shard2 saya matikan, kelihatan kartunya berubah jadi down di dashboard. Health menjadi degraded. Customer 7 yang milik shard2 gagal 503, tetapi customer 8 di shard3 tetap jalan. Daftar customers mengembalikan hasil parsial dengan penanda partial, dan products tetap jalan dari replika. Artinya kegagalan bersifat lokal. Ini pilihan CAP per fitur: baca daftar memilih ketersediaan, checkout memilih konsistensi. Shard2 saya nyalakan lagi dan statusnya kembali up."

## 6 — Benchmark (7:00–8:45)
**Tampil:** tabel benchmark di laporan (9 baris, konfigurasi 1, 2, 3 shard).
**Ucap:** "Benchmark memakai autocannon 20 koneksi selama 15 detik pada tiga endpoint dan tiga konfigurasi shard, data totalnya identik. Query satu shard /customers/7 tercepat di 3 shard: 3.578,60 requests per detik, latensi rata-rata 5,09 milidetik, p99 10 milidetik. Scatter-gather /customers paling berat dan hampir sama di semua konfigurasi, sekitar 197 sampai 203 requests per detik dengan latensi rata-rata sekitar 100 milidetik, karena hasilnya besar dan harus digabung. Products stabil dari replika, sekitar 1.459 sampai 1.575 requests per detik. Catatan jujurnya: ketiga shard berbagi CPU satu laptop yang sama, jadi manfaat yang terbukti di sini adalah distribusi beban dan ketahanan terhadap kegagalan node, bukan lonjakan throughput seperti kalau shard-nya di mesin terpisah."

## 7 — Repositori kode dan laporan (8:45–9:15)
**Tampil:** halaman repositori GitHub, README terlihat, lalu laporan dibuka sekilas: sampul, tabel fragmentasi, tabel benchmark.
**Ucap:** "Kode lengkapnya ada di repositori ini. README-nya berisi cara menjalankan dari nol: install Docker Desktop, menjalankan satu, dua, dan tiga shard, contoh query, benchmark, dan uji kegagalan node. Laporan tertulisnya membahas arsitektur dan dashboard, strategi fragmentasi dan justifikasinya, query satu shard, scatter-gather, dan agregasi, Saga checkout, hasil pengujian kegagalan node, analisis CAP dan PACELC per fitur, serta tabel dan grafik benchmark autocannon."

## 8 — Kesimpulan (9:15–9:45)
**Tampil:** dashboard lagi, tiga shard `up`.
**Ucap:** "Kesimpulannya, sistem ini menunjukkan keputusan inti basis data terdistribusi: fragmentasi berdasarkan kunci, replikasi untuk katalog, scatter-gather dan agregasi parsial, Saga dengan kompensasi, dan pilihan CAP/PACELC yang berbeda per fitur. Kode, README cara menjalankan, dan laporan ada di repositori yang tautannya saya cantumkan di deskripsi. Terima kasih, wassalamu'alaikum."

---

## Judul dan deskripsi YouTube (tinggal salin)

**Judul:** Aplikasi Web E-Commerce Berbasis Database Terdistribusi — Sharding PostgreSQL 3 Shard, Saga, Scatter-Gather | Adriana Syahban 2330511027

**Deskripsi:**
Presentasi tugas Basis Data Terdistribusi — Adriana Syahban, NIM 2330511027, TI-7A, Teknik Informatika UMMI.
Aplikasi web e-commerce dengan PostgreSQL 3 shard via Docker Compose: fragmentasi berdasarkan customer_id dan product_id, replikasi katalog produk, query satu shard, scatter-gather, agregasi lintas shard, transaksi Saga dengan kompensasi, pengujian kegagalan node, analisis CAP/PACELC, dan benchmark autocannon konfigurasi 1/2/3 shard.
Repositori kode: [tempel URL repo GitHub di sini]

## Checklist sebelum upload YouTube
- [ ] Nama, NIM, kelas tampil di awal video (sudah ada di dashboard)
- [ ] Angka benchmark yang diucapkan sama dengan tabel di laporan
- [ ] Deskripsi video berisi tautan repositori kode
- [ ] Video diatur publik / tidak terdaftar sesuai ketentuan dosen, lalu tautannya dikumpulkan sebelum 18 Desember 2026 jam 00.00 WIB

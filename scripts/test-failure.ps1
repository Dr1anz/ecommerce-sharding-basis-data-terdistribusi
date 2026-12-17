# Uji kegagalan node (konfigurasi 3 shard harus sedang berjalan).
# Menunjukkan perilaku tiap endpoint saat shard2 mati, lalu menyalakannya lagi.
# Pemakaian: .\scripts\test-failure.ps1
$ErrorActionPreference = "Continue"

function Show($label, $url) {
    Write-Host "`n--- $label : GET $url"
    curl.exe -s $url
    Write-Host ""
}

Write-Host "=== SEBELUM kegagalan ==="
Show "health" "http://localhost:3000/health"

Write-Host "`n=== Mematikan shard2 (docker compose stop shard2) ==="
docker compose --profile three stop shard2
Start-Sleep -Seconds 2

Show "health (degraded)" "http://localhost:3000/health"
Show "customer 7 di shard2 (harus 503)" "http://localhost:3000/customers/7"
Show "customer 8 di shard3 (harus tetap jalan)" "http://localhost:3000/customers/8"
Show "customers scatter-gather (partial, tanpa shard2)" "http://localhost:3000/customers?limit=5"
Write-Host "`n--- products replika (tetap jalan dari shard lain) : GET http://localhost:3000/products"
$count = (Invoke-RestMethod http://localhost:3000/products).data.Count
Write-Host "jumlah produk dari replika: $count"
Show "agregasi revenue (partial)" "http://localhost:3000/reports/revenue-by-region"

Write-Host "`n--- checkout customer 7 (shard2 mati, harus gagal bersih)"
curl.exe -s -X POST -H "Content-Type: application/json" -d '{\"customer_id\":7,\"product_id\":11,\"qty\":1}' http://localhost:3000/checkout
Write-Host ""

Write-Host "`n=== Menyalakan shard2 lagi ==="
docker compose --profile three start shard2
Start-Sleep -Seconds 5
Show "health (pulih)" "http://localhost:3000/health"

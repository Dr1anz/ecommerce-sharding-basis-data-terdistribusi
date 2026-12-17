# Benchmark autocannon sesuai perintah dosen, untuk satu konfigurasi shard.
# Pemakaian (PowerShell, dari folder proyek, aplikasi harus sudah jalan):
#   .\scripts\benchmark.ps1 -Shards 3
# Hasil ditambahkan ke results\benchmark.csv
param([Parameter(Mandatory = $true)][int]$Shards)

$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force results | Out-Null
$csv = "results\benchmark.csv"
if (-not (Test-Path $csv)) {
    "shard_count,endpoint,requests_per_sec,latency_avg_ms,latency_p99_ms" | Out-File $csv -Encoding utf8
}

$endpoints = @("/customers/7", "/customers", "/products")
foreach ($ep in $endpoints) {
    $url = "http://localhost:3000$ep"
    Write-Host "`n=== $Shards shard : npx autocannon -c 20 -d 15 $url ==="
    $json = npx --yes autocannon -c 20 -d 15 --json $url | ConvertFrom-Json
    $rps = [math]::Round($json.requests.average, 2)
    $avg = [math]::Round($json.latency.average, 2)
    $p99 = [math]::Round($json.latency.p99, 2)
    "$Shards,$ep,$rps,$avg,$p99" | Out-File $csv -Append -Encoding utf8
    Write-Host "req/sec=$rps  latensi rata-rata=${avg}ms  p99=${p99}ms"
}
Write-Host "`nSelesai. Hasil lengkap di $csv"
Get-Content $csv

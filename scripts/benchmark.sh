#!/usr/bin/env bash
# Benchmark autocannon sesuai perintah dosen, untuk satu konfigurasi shard.
# Pemakaian: ./scripts/benchmark.sh 3
set -euo pipefail
SHARDS="${1:?isi jumlah shard: 1, 2, atau 3}"
mkdir -p results
CSV="results/benchmark.csv"
[ -f "$CSV" ] || echo "shard_count,endpoint,requests_per_sec,latency_avg_ms,latency_p99_ms" > "$CSV"
for ep in /customers/7 /customers /products; do
  url="http://localhost:3000$ep"
  echo "=== $SHARDS shard : npx autocannon -c 20 -d 15 $url ==="
  npx --yes autocannon -c 20 -d 15 --json "$url" > /tmp/autocannon.json
  python3 - "$SHARDS" "$ep" >> "$CSV" << 'PY'
import json, sys
d = json.load(open('/tmp/autocannon.json'))
print(f"{sys.argv[1]},{sys.argv[2]},{d['requests']['average']:.2f},{d['latency']['average']:.2f},{d['latency']['p99']:.2f}")
PY
done
echo "Selesai. Hasil lengkap di $CSV"
cat "$CSV"

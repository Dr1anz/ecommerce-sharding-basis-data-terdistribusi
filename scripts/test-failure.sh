#!/usr/bin/env bash
# Uji kegagalan node (konfigurasi 3 shard harus sedang berjalan).
set -u
echo "=== SEBELUM kegagalan ==="
curl -s http://localhost:3000/health; echo
echo "=== Mematikan shard2 ==="
docker compose --profile three stop shard2
sleep 2
for url in /health /customers/7 /customers/8 "/customers?limit=5" /products /reports/revenue-by-region; do
  echo "--- GET $url"
  curl -s "http://localhost:3000$url"; echo
done
echo "--- POST /checkout customer 7 (shard2 mati)"
curl -s -X POST -H 'Content-Type: application/json' \
  -d '{"customer_id":7,"product_id":11,"qty":1}' http://localhost:3000/checkout; echo
echo "=== Menyalakan shard2 lagi ==="
docker compose --profile three start shard2
sleep 5
curl -s http://localhost:3000/health; echo

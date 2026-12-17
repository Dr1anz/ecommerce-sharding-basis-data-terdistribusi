'use strict';
const { shardIndexFor } = require('./sharding');

const CUSTOMER_COUNT = 3000;
const PRODUCT_COUNT = 200;
const ORDER_COUNT = 6000;
const REGIONS = ['Jawa Barat', 'Jawa Tengah', 'Jawa Timur', 'DKI Jakarta', 'Banten', 'Sumatera Utara'];
const CATEGORIES = ['Elektronik', 'Fashion', 'Rumah Tangga', 'Olahraga', 'Kecantikan', 'Otomotif'];

// PRNG deterministik (mulberry32) agar data sama di setiap konfigurasi benchmark.
function mulberry32(seed) {
  return function next() {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function insertBatch(pool, table, columns, rows) {
  if (rows.length === 0) return;
  const width = columns.length;
  const values = [];
  const placeholders = rows.map((row, r) => {
    row.forEach((v) => values.push(v));
    return `(${columns.map((_, c) => `$${r * width + c + 1}`).join(',')})`;
  });
  await pool.query(
    `INSERT INTO ${table} (${columns.join(',')}) VALUES ${placeholders.join(',')} ON CONFLICT DO NOTHING`,
    values
  );
}

async function insertInChunks(pool, table, columns, rows, chunk = 500) {
  for (let i = 0; i < rows.length; i += chunk) {
    await insertBatch(pool, table, columns, rows.slice(i, i + chunk));
  }
}

/**
 * Seed ulang deterministik setiap startup: tabel dikosongkan lalu diisi
 * sesuai SHARD_COUNT aktif. Ini membuat perbandingan 1/2/3 shard adil
 * (data total sama, distribusinya yang berubah) dan seed bersifat idempotent.
 * Konsekuensi: data hasil checkout demo hilang saat aplikasi restart.
 */
async function seed(pools) {
  const shardCount = pools.length;
  const rand = mulberry32(1027);

  for (const pool of pools) {
    await pool.query(
      'TRUNCATE saga_log, payments, order_items, orders, inventory, products, customers RESTART IDENTITY CASCADE'
    );
  }

  // Products: direplikasi ke SEMUA shard (read-heavy, jarang berubah).
  const products = [];
  for (let id = 1; id <= PRODUCT_COUNT; id++) {
    const category = CATEGORIES[id % CATEGORIES.length];
    products.push([id, `Produk ${id}`, category, 10000 + ((id * 137) % 90) * 5000, `Deskripsi produk ${id}`]);
  }
  for (const pool of pools) {
    await insertInChunks(pool, 'products', ['id', 'name', 'category', 'price', 'description'], products);
  }

  // Inventory: di-shard berdasarkan product_id (satu baris hanya di shard pemilik).
  const inventoryByShard = pools.map(() => []);
  for (let id = 1; id <= PRODUCT_COUNT; id++) {
    inventoryByShard[shardIndexFor(id, shardCount)].push([id, 100]);
  }
  for (let i = 0; i < pools.length; i++) {
    await insertInChunks(pools[i], 'inventory', ['product_id', 'stock'], inventoryByShard[i]);
  }

  // Customers: di-shard berdasarkan customer_id.
  const customersByShard = pools.map(() => []);
  for (let id = 1; id <= CUSTOMER_COUNT; id++) {
    customersByShard[shardIndexFor(id, shardCount)].push([
      id, `Customer ${id}`, `customer${id}@example.com`, REGIONS[id % REGIONS.length],
    ]);
  }
  for (let i = 0; i < pools.length; i++) {
    await insertInChunks(pools[i], 'customers', ['id', 'name', 'email', 'region'], customersByShard[i]);
  }

  // Orders/order_items/payments: mengikuti shard customer pemiliknya.
  const ordersByShard = pools.map(() => []);
  const itemsByShard = pools.map(() => []);
  const paymentsByShard = pools.map(() => []);
  for (let n = 1; n <= ORDER_COUNT; n++) {
    const customerId = 1 + Math.floor(rand() * CUSTOMER_COUNT);
    const productId = 1 + Math.floor(rand() * PRODUCT_COUNT);
    const qty = 1 + Math.floor(rand() * 3);
    const unitPrice = products[productId - 1][3];
    const total = qty * unitPrice;
    const idx = shardIndexFor(customerId, shardCount);
    const orderId = `seed-order-${n}`;
    ordersByShard[idx].push([orderId, customerId, productId, qty, total, 'COMPLETED']);
    itemsByShard[idx].push([`seed-item-${n}`, orderId, productId, qty, unitPrice]);
    paymentsByShard[idx].push([`seed-payment-${n}`, orderId, customerId, total, 'PAID']);
  }
  for (let i = 0; i < pools.length; i++) {
    await insertInChunks(pools[i], 'orders', ['id', 'customer_id', 'product_id', 'qty', 'total_amount', 'status'], ordersByShard[i]);
    await insertInChunks(pools[i], 'order_items', ['id', 'order_id', 'product_id', 'qty', 'unit_price'], itemsByShard[i]);
    await insertInChunks(pools[i], 'payments', ['id', 'order_id', 'customer_id', 'amount', 'status'], paymentsByShard[i]);
  }

  console.log(`Seed selesai: ${CUSTOMER_COUNT} customers, ${PRODUCT_COUNT} products (replikasi), ` +
    `${ORDER_COUNT} orders, tersebar di ${shardCount} shard.`);
}

module.exports = { seed, CUSTOMER_COUNT, PRODUCT_COUNT, ORDER_COUNT };

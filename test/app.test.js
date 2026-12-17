'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createApp } = require('../src/app');

// Pool PostgreSQL palsu (mock) untuk menguji endpoint tanpa Docker.
class FakePool {
  constructor(customers, stock) {
    this.customers = customers;
    this.stock = stock; // Map product_id -> stok, hanya shard pemilik inventory
    this.orders = new Map();
    this.down = false;
  }

  async query(sql, params = []) {
    if (this.down) throw new Error('connection refused (mock shard down)');
    if (sql.includes('SELECT 1')) return { rows: [{ '?column?': 1 }] };
    if (sql.includes('FROM customers WHERE id')) {
      const c = this.customers.find((x) => x.id === params[0]);
      return { rows: c ? [c] : [] };
    }
    if (sql.includes('FROM customers ORDER BY')) return { rows: this.customers };
    if (sql.includes('FROM products WHERE id')) {
      return { rows: [{ id: params[0], name: `Produk ${params[0]}`, price: '50000.00' }] };
    }
    if (sql.includes('FROM products ORDER BY')) {
      return { rows: [{ id: 1, name: 'Produk 1', category: 'Elektronik', price: '50000.00', description: '' }] };
    }
    if (sql.includes('GROUP BY c.region')) {
      return { rows: [{ region: 'Jawa Barat', order_count: 2, revenue: 100000 }] };
    }
    if (sql.includes('INSERT INTO orders')) {
      this.orders.set(params[0], { id: params[0], status: 'PENDING' });
      return { rows: [] };
    }
    if (sql.includes("UPDATE orders SET status = 'CANCELLED'")) {
      this.orders.get(params[0]).status = 'CANCELLED';
      return { rows: [] };
    }
    if (sql.includes("UPDATE orders SET status = 'COMPLETED'")) {
      this.orders.get(params[0]).status = 'COMPLETED';
      return { rows: [] };
    }
    if (sql.includes('UPDATE inventory SET stock = stock -')) {
      const [pid, qty] = params;
      if (!this.stock.has(pid) || this.stock.get(pid) < qty) return { rows: [] };
      this.stock.set(pid, this.stock.get(pid) - qty);
      return { rows: [{ stock: this.stock.get(pid) }] };
    }
    if (sql.includes('UPDATE inventory SET stock = stock +')) {
      const [pid, qty] = params;
      this.stock.set(pid, (this.stock.get(pid) || 0) + qty);
      return { rows: [] };
    }
    return { rows: [] }; // INSERT order_items/payments/saga_log
  }
}

async function withServer(pools, fn) {
  const server = createApp(pools).listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await fn(base); } finally { server.close(); }
}

function makePools() {
  // customer 7 -> shard2 (indeks 1); inventory produk 11 -> shard3 (indeks 2)
  return [
    new FakePool([{ id: 3, name: 'Customer 3', email: 'c3@example.com', region: 'Banten' }], new Map()),
    new FakePool([{ id: 7, name: 'Customer 7', email: 'c7@example.com', region: 'Jawa Barat' }], new Map()),
    new FakePool([{ id: 8, name: 'Customer 8', email: 'c8@example.com', region: 'Jawa Timur' }], new Map([[11, 100]])),
  ];
}

test('GET /customers/7 routing satu shard ke shard2', async () => {
  await withServer(makePools(), async (base) => {
    const r = await fetch(`${base}/customers/7`);
    const body = await r.json();
    assert.strictEqual(r.status, 200);
    assert.strictEqual(body.data.id, 7);
    assert.strictEqual(body.shard, 'shard2');
  });
});

test('GET /customers scatter-gather menggabungkan dan mengurutkan', async () => {
  await withServer(makePools(), async (base) => {
    const body = await (await fetch(`${base}/customers`)).json();
    assert.deepStrictEqual(body.data.map((c) => c.id), [3, 7, 8]);
    assert.strictEqual(body.partial, false);
  });
});

test('scatter-gather partial saat satu shard mati', async () => {
  const pools = makePools();
  pools[1].down = true;
  await withServer(pools, async (base) => {
    const body = await (await fetch(`${base}/customers`)).json();
    assert.deepStrictEqual(body.data.map((c) => c.id), [3, 8]);
    assert.strictEqual(body.partial, true);
    assert.deepStrictEqual(body.shards_failed, ['shard2']);
    const single = await fetch(`${base}/customers/7`);
    assert.strictEqual(single.status, 503);
    const other = await fetch(`${base}/customers/8`);
    assert.strictEqual(other.status, 200);
  });
});

test('agregasi revenue lintas shard digabung per region', async () => {
  await withServer(makePools(), async (base) => {
    const body = await (await fetch(`${base}/reports/revenue-by-region`)).json();
    assert.strictEqual(body.data[0].order_count, 6);
    assert.strictEqual(body.data[0].revenue, 300000);
  });
});

test('checkout lintas shard sukses: stok berkurang, order COMPLETED', async () => {
  const pools = makePools();
  await withServer(pools, async (base) => {
    const r = await fetch(`${base}/checkout`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customer_id: 7, product_id: 11, qty: 2 }),
    });
    const body = await r.json();
    assert.strictEqual(r.status, 201);
    assert.strictEqual(body.cross_shard, true);
    assert.strictEqual(body.customer_shard, 'shard2');
    assert.strictEqual(body.inventory_shard, 'shard3');
    assert.strictEqual(pools[2].stock.get(11), 98);
  });
});

test('checkout gagal pembayaran: kompensasi stok kembali + order CANCELLED', async () => {
  const pools = makePools();
  await withServer(pools, async (base) => {
    const r = await fetch(`${base}/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Simulate-Failure': 'payment' },
      body: JSON.stringify({ customer_id: 7, product_id: 11, qty: 2 }),
    });
    const body = await r.json();
    assert.strictEqual(r.status, 503);
    assert.strictEqual(body.data.status, 'CANCELLED');
    assert.strictEqual(pools[2].stock.get(11), 100);
    assert.ok(body.saga.some((s) => s.step === 'reserve_stock' && s.status === 'COMPENSATED'));
  });
});

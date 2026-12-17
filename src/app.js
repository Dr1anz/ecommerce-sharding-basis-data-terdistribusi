'use strict';
const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { shardIndexFor, shardName } = require('./sharding');
const { runSaga } = require('./saga');

function createApp(pools) {
  const shardCount = pools.length;
  const app = express();
  app.use(express.json());

  const meta = (extra) => ({ shard_count: shardCount, ...extra });

  // ---------- GET /health : status tiap shard ----------
  app.get('/health', async (req, res) => {
    const shards = await Promise.all(pools.map(async (pool, i) => {
      try {
        await pool.query('SELECT 1');
        return { shard: shardName(i), status: 'up' };
      } catch (err) {
        return { shard: shardName(i), status: 'down', error: err.message };
      }
    }));
    const down = shards.filter((s) => s.status === 'down').length;
    res.status(down === pools.length ? 503 : 200).json({
      status: down === 0 ? 'ok' : 'degraded',
      ...meta({ shards }),
    });
  });

  // ---------- GET /customers/:id : query SATU shard ----------
  app.get('/customers/:id', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'id harus bilangan bulat' });
    const idx = shardIndexFor(id, shardCount);
    try {
      const { rows } = await pools[idx].query(
        'SELECT id, name, email, region FROM customers WHERE id = $1', [id]
      );
      if (rows.length === 0) {
        return res.status(404).json({ error: 'customer tidak ditemukan', ...meta({ shard: shardName(idx) }) });
      }
      return res.json({ data: rows[0], ...meta({ shard: shardName(idx), routing: `${id} mod ${shardCount} = ${idx}` }) });
    } catch (err) {
      return res.status(503).json({
        error: `shard pemilik customer ${id} tidak dapat dijangkau`,
        ...meta({ shard: shardName(idx), detail: err.message }),
      });
    }
  });

  // ---------- GET /customers : SCATTER-GATHER ke semua shard ----------
  app.get('/customers', async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 3000, 1), 10000);
    const results = await Promise.allSettled(pools.map((pool) => pool.query(
      'SELECT id, name, email, region FROM customers ORDER BY id LIMIT $1', [limit]
    )));
    const data = [];
    const failed = [];
    results.forEach((r, i) => {
      if (r.status === 'fulfilled') data.push(...r.value.rows);
      else failed.push(shardName(i));
    });
    data.sort((a, b) => a.id - b.id);
    return res.json({
      data: data.slice(0, limit),
      ...meta({
        partial: failed.length > 0,
        shards_queried: pools.length - failed.length,
        shards_failed: failed,
        total_returned: Math.min(data.length, limit),
      }),
    });
  });

  // ---------- GET /products : tabel REPLIKASI, baca dari shard sehat pertama ----------
  app.get('/products', async (req, res) => {
    for (let i = 0; i < pools.length; i++) {
      try {
        const { rows } = await pools[i].query(
          'SELECT id, name, category, price, description FROM products ORDER BY id'
        );
        return res.json({ data: rows, ...meta({ source_shard: shardName(i), replicated: true }) });
      } catch (_) { /* coba replika berikutnya */ }
    }
    return res.status(503).json({ error: 'semua replika products tidak dapat dijangkau', ...meta({}) });
  });

  // ---------- GET /reports/revenue-by-region : AGREGASI lintas shard ----------
  app.get('/reports/revenue-by-region', async (req, res) => {
    const sql = `
      SELECT c.region AS region,
             COUNT(*)::int AS order_count,
             COALESCE(SUM(o.total_amount), 0)::float AS revenue
      FROM orders o JOIN customers c ON c.id = o.customer_id
      WHERE o.status = 'COMPLETED'
      GROUP BY c.region`;
    const results = await Promise.allSettled(pools.map((pool) => pool.query(sql)));
    const byRegion = new Map();
    const failed = [];
    results.forEach((r, i) => {
      if (r.status !== 'fulfilled') { failed.push(shardName(i)); return; }
      for (const row of r.value.rows) {
        const cur = byRegion.get(row.region) || { region: row.region, order_count: 0, revenue: 0 };
        cur.order_count += row.order_count;
        cur.revenue += row.revenue;
        byRegion.set(row.region, cur);
      }
    });
    const data = [...byRegion.values()].sort((a, b) => b.revenue - a.revenue);
    return res.json({
      data,
      ...meta({ partial: failed.length > 0, shards_failed: failed }),
    });
  });

  // ---------- POST /checkout : transaksi lintas shard (Saga) ----------
  app.post('/checkout', async (req, res) => {
    const { customer_id: customerId, product_id: productId, qty } = req.body || {};
    const simulate = String(req.get('X-Simulate-Failure') || '').toLowerCase();
    if (![customerId, productId, qty].every(Number.isInteger) || qty <= 0) {
      return res.status(400).json({ error: 'body wajib {customer_id, product_id, qty} bilangan bulat, qty > 0' });
    }
    const custIdx = shardIndexFor(customerId, shardCount);
    const invIdx = shardIndexFor(productId, shardCount);
    const custPool = pools[custIdx];
    const invPool = pools[invIdx];
    const orderId = `ord-${crypto.randomUUID()}`;
    const idempotencyKey = req.get('Idempotency-Key') || null;

    let product;
    try {
      const cust = await custPool.query('SELECT id FROM customers WHERE id = $1', [customerId]);
      if (cust.rows.length === 0) return res.status(404).json({ error: 'customer tidak ditemukan' });
      // products direplikasi: baca dari shard customer
      const prod = await custPool.query('SELECT id, name, price FROM products WHERE id = $1', [productId]);
      if (prod.rows.length === 0) return res.status(404).json({ error: 'product tidak ditemukan' });
      product = prod.rows[0];
    } catch (err) {
      return res.status(503).json({
        error: 'shard customer tidak dapat dijangkau, checkout dibatalkan sebelum order dibuat',
        ...meta({ shard: shardName(custIdx), detail: err.message }),
      });
    }
    const total = Number(product.price) * qty;
    let stockReserved = false;

    const logSaga = async (entry) => {
      await custPool.query(
        'INSERT INTO saga_log (order_id, step, status, detail) VALUES ($1,$2,$3,$4)',
        [orderId, entry.step, entry.status, entry.detail]
      );
    };

    const steps = [
      {
        name: 'create_order',
        action: async () => {
          await custPool.query(
            `INSERT INTO orders (id, customer_id, product_id, qty, total_amount, status, idempotency_key)
             VALUES ($1,$2,$3,$4,$5,'PENDING',$6)`,
            [orderId, customerId, productId, qty, total, idempotencyKey]
          );
          await custPool.query(
            'INSERT INTO order_items (id, order_id, product_id, qty, unit_price) VALUES ($1,$2,$3,$4,$5)',
            [`item-${crypto.randomUUID()}`, orderId, productId, qty, product.price]
          );
          return { detail: `order PENDING di ${shardName(custIdx)}` };
        },
        compensate: async () => {
          await custPool.query("UPDATE orders SET status = 'CANCELLED' WHERE id = $1", [orderId]);
        },
      },
      {
        name: 'reserve_stock',
        action: async () => {
          if (simulate === 'stock') throw new Error('simulasi kegagalan reservasi stok (X-Simulate-Failure: stock)');
          const { rows } = await invPool.query(
            `UPDATE inventory SET stock = stock - $2, updated_at = now()
             WHERE product_id = $1 AND stock >= $2 RETURNING stock`,
            [productId, qty]
          );
          if (rows.length === 0) {
            const err = new Error('stok tidak mencukupi atau produk tidak ada di inventory');
            err.code = 'INSUFFICIENT_STOCK';
            throw err;
          }
          stockReserved = true;
          return { detail: `stok dikurangi ${qty} di ${shardName(invIdx)}, sisa ${rows[0].stock}` };
        },
        compensate: async () => {
          if (!stockReserved) return;
          await invPool.query(
            'UPDATE inventory SET stock = stock + $2, updated_at = now() WHERE product_id = $1',
            [productId, qty]
          );
          stockReserved = false;
        },
      },
      {
        name: 'payment',
        action: async () => {
          if (simulate === 'payment') {
            await custPool.query(
              'INSERT INTO payments (id, order_id, customer_id, amount, status) VALUES ($1,$2,$3,$4,$5)',
              [`pay-${crypto.randomUUID()}`, orderId, customerId, total, 'FAILED']
            );
            throw new Error('simulasi kegagalan pembayaran (X-Simulate-Failure: payment)');
          }
          await custPool.query(
            'INSERT INTO payments (id, order_id, customer_id, amount, status) VALUES ($1,$2,$3,$4,$5)',
            [`pay-${crypto.randomUUID()}`, orderId, customerId, total, 'PAID']
          );
          await custPool.query("UPDATE orders SET status = 'COMPLETED' WHERE id = $1", [orderId]);
          return { detail: `pembayaran PAID di ${shardName(custIdx)}` };
        },
        // pembayaran adalah langkah terakhir; kompensasinya ditangani
        // oleh kompensasi reserve_stock + create_order bila langkah ini gagal
      },
    ];

    try {
      const { log } = await runSaga(steps, logSaga);
      return res.status(201).json({
        data: {
          order_id: orderId, customer_id: customerId, product_id: productId, qty,
          total_amount: total, status: 'COMPLETED',
        },
        ...meta({
          customer_shard: shardName(custIdx),
          inventory_shard: shardName(invIdx),
          cross_shard: custIdx !== invIdx,
          saga: log,
        }),
      });
    } catch (err) {
      const status = err.code === 'INSUFFICIENT_STOCK' ? 409 : 503;
      return res.status(status).json({
        error: `checkout gagal pada langkah ${err.failedStep}: ${err.message}`,
        data: { order_id: orderId, status: 'CANCELLED' },
        ...meta({
          customer_shard: shardName(custIdx),
          inventory_shard: shardName(invIdx),
          cross_shard: custIdx !== invIdx,
          saga: err.sagaLog || [],
          compensation: 'order dibatalkan dan stok dikembalikan bila sudah ter-reservasi',
        }),
      });
    }
  });

  // ---------- GET / : dashboard web ----------
  const dashboard = fs.readFileSync(path.join(__dirname, 'dashboard.html'), 'utf8');
  app.get('/', (req, res) => res.type('html').send(dashboard));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => res.status(500).json({ error: err.message }));
  return app;
}

module.exports = { createApp };

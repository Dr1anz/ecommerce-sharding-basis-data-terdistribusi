'use strict';
const { Pool } = require('pg');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  region TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  price NUMERIC(14,2) NOT NULL CHECK (price >= 0),
  description TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS inventory (
  product_id INTEGER PRIMARY KEY,
  stock INTEGER NOT NULL CHECK (stock >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  customer_id INTEGER NOT NULL,
  product_id INTEGER NOT NULL,
  qty INTEGER NOT NULL CHECK (qty > 0),
  total_amount NUMERIC(14,2) NOT NULL,
  status TEXT NOT NULL,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  product_id INTEGER NOT NULL,
  qty INTEGER NOT NULL,
  unit_price NUMERIC(14,2) NOT NULL
);
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  customer_id INTEGER NOT NULL,
  amount NUMERIC(14,2) NOT NULL,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS saga_log (
  id BIGSERIAL PRIMARY KEY,
  order_id TEXT NOT NULL,
  step TEXT NOT NULL,
  status TEXT NOT NULL,
  detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_customers_region ON customers(region);
CREATE INDEX IF NOT EXISTS idx_orders_customer ON orders(customer_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);
`;

function createPools(shardCount) {
  const pools = [];
  for (let i = 1; i <= shardCount; i++) {
    pools.push(new Pool({
      host: process.env[`SHARD${i}_HOST`] || `shard${i}`,
      port: Number(process.env.DB_PORT || 5432),
      user: process.env.DB_USER || 'ecommerce',
      password: process.env.DB_PASSWORD || 'ecommerce',
      database: process.env.DB_NAME || 'ecommerce',
      max: 10,
      connectionTimeoutMillis: 3000,
      query_timeout: 5000,
    }));
  }
  return pools;
}

async function waitForShard(pool, name, retries = 30) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await pool.query('SELECT 1');
      return true;
    } catch (err) {
      if (attempt === retries) throw new Error(`${name} tidak siap: ${err.message}`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  return false;
}

async function initSchema(pools) {
  for (let i = 0; i < pools.length; i++) {
    await waitForShard(pools[i], `shard${i + 1}`);
    await pools[i].query(SCHEMA);
  }
}

module.exports = { createPools, initSchema, SCHEMA };

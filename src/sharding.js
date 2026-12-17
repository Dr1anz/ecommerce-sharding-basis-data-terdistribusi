'use strict';

/**
 * Fungsi routing shard.
 * Kunci shard customers/orders/order_items/payments: customer_id.
 * Kunci shard inventory: product_id.
 * Rumus: indeks shard (0-based) = id mod SHARD_COUNT.
 * Contoh SHARD_COUNT=3: customer 7 -> 7 mod 3 = 1 -> shard2.
 */
function shardIndexFor(id, shardCount) {
  if (!Number.isInteger(shardCount) || shardCount < 1) {
    throw new Error('SHARD_COUNT harus bilangan bulat >= 1');
  }
  const n = Number(id);
  if (!Number.isInteger(n)) throw new Error('id harus bilangan bulat');
  return ((n % shardCount) + shardCount) % shardCount;
}

function shardName(index) {
  return `shard${index + 1}`;
}

module.exports = { shardIndexFor, shardName };

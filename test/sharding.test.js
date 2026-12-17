'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { shardIndexFor, shardName } = require('../src/sharding');

test('routing customer 7 pada 3 shard -> shard2', () => {
  assert.strictEqual(shardIndexFor(7, 3), 1);
  assert.strictEqual(shardName(1), 'shard2');
});

test('routing 1 shard selalu shard1', () => {
  for (const id of [1, 7, 100, 3000]) assert.strictEqual(shardIndexFor(id, 1), 0);
});

test('distribusi 3000 customer merata di 3 shard', () => {
  const counts = [0, 0, 0];
  for (let id = 1; id <= 3000; id++) counts[shardIndexFor(id, 3)]++;
  assert.deepStrictEqual(counts, [1000, 1000, 1000]);
});

test('distribusi 3000 customer merata di 2 shard', () => {
  const counts = [0, 0];
  for (let id = 1; id <= 3000; id++) counts[shardIndexFor(id, 2)]++;
  assert.deepStrictEqual(counts, [1500, 1500]);
});

test('checkout customer 7 produk 11 lintas shard pada 3 shard', () => {
  assert.notStrictEqual(shardIndexFor(7, 3), shardIndexFor(11, 3));
});

'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { runSaga } = require('../src/saga');

test('saga sukses: semua langkah COMPLETED, tanpa kompensasi', async () => {
  const done = [];
  const { log } = await runSaga([
    { name: 'create_order', action: async () => { done.push('order'); }, compensate: async () => done.push('cancel') },
    { name: 'reserve_stock', action: async () => { done.push('stock'); }, compensate: async () => done.push('restore') },
    { name: 'payment', action: async () => { done.push('pay'); } },
  ]);
  assert.deepStrictEqual(done, ['order', 'stock', 'pay']);
  assert.ok(log.every((e) => e.status === 'COMPLETED'));
});

test('pembayaran gagal: stok dikembalikan lalu order dibatalkan (urutan terbalik)', async () => {
  const done = [];
  await assert.rejects(runSaga([
    { name: 'create_order', action: async () => { done.push('order'); }, compensate: async () => done.push('cancel-order') },
    { name: 'reserve_stock', action: async () => { done.push('stock'); }, compensate: async () => done.push('restore-stock') },
    { name: 'payment', action: async () => { throw new Error('payment gagal'); } },
  ]), /payment gagal/);
  assert.deepStrictEqual(done, ['order', 'stock', 'restore-stock', 'cancel-order']);
});

test('stok gagal: hanya order yang dikompensasi', async () => {
  const done = [];
  await assert.rejects(runSaga([
    { name: 'create_order', action: async () => { done.push('order'); }, compensate: async () => done.push('cancel-order') },
    { name: 'reserve_stock', action: async () => { throw new Error('stok habis'); }, compensate: async () => done.push('restore-stock') },
    { name: 'payment', action: async () => { done.push('pay'); } },
  ]), /stok habis/);
  assert.deepStrictEqual(done, ['order', 'cancel-order']);
});

test('kompensasi gagal dicatat, error asli tetap dilempar', async () => {
  const err = await runSaga([
    { name: 'a', action: async () => {}, compensate: async () => { throw new Error('kompensasi gagal'); } },
    { name: 'b', action: async () => { throw new Error('langkah b gagal'); } },
  ]).catch((e) => e);
  assert.strictEqual(err.message, 'langkah b gagal');
  assert.ok(err.sagaLog.some((e) => e.status === 'COMPENSATION_FAILED'));
});

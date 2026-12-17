'use strict';
const { createPools, initSchema } = require('./db');
const { seed } = require('./seed');
const { createApp } = require('./app');

async function main() {
  const shardCount = Number(process.env.SHARD_COUNT || 3);
  if (![1, 2, 3].includes(shardCount)) {
    throw new Error('SHARD_COUNT harus 1, 2, atau 3');
  }
  const pools = createPools(shardCount);
  console.log(`Menyiapkan ${shardCount} shard...`);
  await initSchema(pools);
  await seed(pools);
  const app = createApp(pools);
  const port = Number(process.env.PORT || 3000);
  app.listen(port, () => console.log(`Aplikasi berjalan di http://localhost:${port} (${shardCount} shard)`));
}

main().catch((err) => {
  console.error('Gagal start:', err.message);
  process.exit(1);
});

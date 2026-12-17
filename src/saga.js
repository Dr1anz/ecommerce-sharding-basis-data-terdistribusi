'use strict';

/**
 * Orkestrator Saga generik.
 * Setiap langkah: { name, action: async () => hasil, compensate: async () => void }
 * Bila langkah ke-i gagal, kompensasi langkah i-1 .. 0 dijalankan terbalik.
 * Kompensasi yang ikut gagal dicatat, tidak menutupi error asli.
 */
async function runSaga(steps, onEvent) {
  const completed = [];
  const log = [];
  const emit = async (step, status, detail) => {
    const entry = { step, status, detail: detail || null };
    log.push(entry);
    if (onEvent) {
      try { await onEvent(entry); } catch (_) { /* log tidak boleh menggagalkan saga */ }
    }
  };

  for (const step of steps) {
    try {
      const result = await step.action();
      completed.push(step);
      await emit(step.name, 'COMPLETED', result && result.detail);
    } catch (err) {
      await emit(step.name, 'FAILED', err.message);
      for (const done of [...completed].reverse()) {
        if (!done.compensate) continue;
        try {
          await done.compensate();
          await emit(done.name, 'COMPENSATED', null);
        } catch (compErr) {
          await emit(done.name, 'COMPENSATION_FAILED', compErr.message);
        }
      }
      err.sagaLog = log;
      err.failedStep = step.name;
      throw err;
    }
  }
  return { log };
}

module.exports = { runSaga };

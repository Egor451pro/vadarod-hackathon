import './config.js';
import { buildApp } from './app.js';
import { config } from './config.js';
import { startOperatorBackground } from './modules/operator/background.js';
import { closeDb } from './db/client.js';

const mode = config.SERVICE_MODE === 'bank' ? 'bank' : config.SERVICE_MODE;
if (mode === 'bank') {
  console.error('[server] SERVICE_MODE=bank — use bankServer.ts / npm run start:bank');
  process.exit(1);
}

const app = await buildApp({ mode });

const operatorTimer = mode === 'all' || mode === 'agent'
  ? startOperatorBackground((config.ABS_DELAY_SECONDS || 5) * 1000)
  : undefined;

const shutdown = async (signal: string) => {
  console.log(`\n[server] ${signal} received — shutting down...`);
  if (operatorTimer) clearInterval(operatorTimer);
  await app.close();
  await closeDb();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await app.listen({ port: config.PORT, host: '0.0.0.0' });
  console.log(`🚀 API (${mode}) listening on http://0.0.0.0:${config.PORT}`);
  if (mode === 'agent') {
    console.log(`   BANK_BASE_URL=${config.BANK_BASE_URL ?? `http://127.0.0.1:${config.BANK_PORT}`}`);
  }
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

import './config.js'; // validate env early
import { buildApp } from './app.js';
import { config } from './config.js';
import { startOperatorBackground } from './modules/operator/background.js';
import { closeDb } from './db/client.js';

const app = await buildApp();

// Operator background job
const operatorTimer = startOperatorBackground(5000);

// Graceful shutdown
const shutdown = async (signal: string) => {
  console.log(`\n[server] ${signal} received — shutting down...`);
  clearInterval(operatorTimer);
  await app.close();
  await closeDb();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await app.listen({ port: config.PORT, host: '0.0.0.0' });
  console.log(`🚀 API listening on http://0.0.0.0:${config.PORT}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

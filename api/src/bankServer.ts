import './config.js';
import { buildApp } from './app.js';
import { config } from './config.js';
import { closeDb } from './db/client.js';

const app = await buildApp({ mode: 'bank' });

const shutdown = async (signal: string) => {
  console.log(`\n[bank] ${signal} received — shutting down...`);
  await app.close();
  await closeDb();
  process.exit(0);
};

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await app.listen({ port: config.BANK_PORT, host: '0.0.0.0' });
  console.log(`🏦 Bank listening on http://0.0.0.0:${config.BANK_PORT}`);
} catch (err) {
  app.log.error(err);
  process.exit(1);
}

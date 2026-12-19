import { app, initialize } from './app.js';
import { config } from './config.js';
import { PROVIDERS } from './providers.js';
import { saveState } from './db.js';
import { flushAnalytics } from './analytics.js';

async function start() {
  await initialize();
  app.listen(config.port, () => {
    console.log(`\n  NovaAI is running at http://localhost:${config.port}\n`);
    console.log(`  Environment: ${config.isProd ? 'production' : 'development'}`);
    console.log(`  Providers: ${PROVIDERS.length}`);
  });
}

start().catch((err) => {
  console.error('[server] Failed to start:', err);
  process.exit(1);
});

// Make sure a pending local write is flushed when the process stops.
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, async () => {
    await flushAnalytics();
    await saveState();
    process.exit(0);
  });
}

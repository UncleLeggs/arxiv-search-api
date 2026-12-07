import { createApp } from './app';
import { config } from './config';

const app = createApp();

const server = app.listen(config.port, () => {
  // eslint-disable-next-line no-console
  console.log(
    `arxiv-search-api listening on :${config.port} ` +
      `(engines: arxiv${config.demoApiKey ? ', api_key required' : ', open'})`,
  );
});

// Graceful shutdown so container platforms can stop us cleanly.
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    // eslint-disable-next-line no-console
    console.log(`${sig} received, shutting down.`);
    server.close(() => process.exit(0));
  });
}

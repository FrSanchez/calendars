import { createApiApp, createApp } from './app.js';
import { PORT } from './config.js';
import { closeBrowser } from './renderPdf.js';

const app = process.env.API_ONLY === '1' ? createApiApp() : createApp();
const server = app.listen(PORT, '127.0.0.1', () => {
  console.log(`Calendar Builder running at http://localhost:${PORT}`);
});

async function shutdown() {
  server.close();
  await closeBrowser();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

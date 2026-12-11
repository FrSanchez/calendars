import { createApp } from './app.js';
import { PORT, DATA_DIR } from './config.js';
import { closeBrowser } from './renderPdf.js';

const server = createApp().listen(PORT, '127.0.0.1', () => {
  console.log(`Calendar Builder running at http://localhost:${PORT}  (data: ${DATA_DIR})`);
});

async function shutdown() {
  server.close();
  await closeBrowser();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

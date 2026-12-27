process.exitCode = 1;
require('./fixture.cjs');
const http = require('node:http');
const next = require('next');
const app = next({ dev: false, hostname: '127.0.0.1', port: 3225 });
app.prepare().then(() => {
  console.log('Prepared fixture');
  const server = http.createServer(app.getRequestHandler());
  server.on('error', (err) => {
    console.error(err.code);
    process.exit(1);
  });
  server.listen(0, '127.0.0.1', async () => {
    process.env.FIXTURE_PORT = String(server.address().port);
    try {
      await import('./accounts-http.mjs');
      process.exitCode = 0;
    } catch (e) {
      console.error(e.message, e.stack?.split('\n')[1]);
      process.exitCode = 1;
    } finally {
      server.close();
      await app.close();
    }
  });
});

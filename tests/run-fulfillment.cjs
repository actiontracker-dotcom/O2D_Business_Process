// Preloads googleapis fixture BEFORE Next loads server bundles. No external I/O.
const fixture = require('./fixture.cjs');
for (const [name, grid] of Object.entries(fixture.db)) if (name !== 'Users') grid.splice(1);
fixture.add('Orders', { 'Order ID': 'HTTP-PARTIAL', 'Order Status': 'Material Required', 'Customer ID': 'C', 'Customer Name': 'HTTP fixture', 'Order Date': '2026-01-01', 'Total Order Amount': 50000 });
for (let i = 0; i < 5; i++) {
  fixture.add('Order_Items', { 'Order ID': 'HTTP-PARTIAL', 'Order Item ID': 'HL' + i, 'Part No': 'HP' + i, UOM: 'PCS', 'Ordered Qty': 10, 'Required Qty': 10, 'Unit Price': 1000, 'Basic Amount': 10000, 'Total Amount': 10000 });
  fixture.add('Inventory', { 'Parts No': 'HP' + i, 'A RAIPUR': i < 3 ? 10 : 0 });
}
const http = require('node:http'), next = require('next');
const app = next({ dev: false, hostname: '127.0.0.1', port: 3226 });
app.prepare().then(() => {
  const server = http.createServer(app.getRequestHandler());
  server.listen(process.env.FULFILLMENT_BROWSER ? 3226 : 0, '127.0.0.1', async () => {
    process.env.FIXTURE_PORT = String(server.address().port);
    if (process.env.FULFILLMENT_BROWSER) { console.log('Isolated browser fixture at http://127.0.0.1:3226'); return; }
    try { await import('./fulfillment-http.mjs'); process.exitCode = 0; }
    catch (e) { console.error(e); process.exitCode = 1; }
    finally { server.close(); await app.close(); }
  });
}).catch(e => { console.error(e); process.exitCode = 1; });

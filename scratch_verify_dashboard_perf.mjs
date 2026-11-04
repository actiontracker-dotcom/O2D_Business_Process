import fs from 'fs';
import { performance } from 'perf_hooks';

try {
  const envFile = fs.readFileSync('.env.local', 'utf8');
  envFile.split('\n').forEach(line => {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith('#')) {
      const idx = trimmed.indexOf('=');
      if (idx > 0) {
        const key = trimmed.slice(0, idx).trim();
        const val = trimmed.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
        process.env[key] = val;
      }
    }
  });
} catch (e) {
  console.error('Error loading .env.local:', e.message);
}

async function run() {
  const { getOTDDashboard } = await import('./src/lib/otdDashboard/otdDashboardService.js');

  console.log('=== CALL 1 (Initial Read) ===');
  const t0 = performance.now();
  const res1 = await getOTDDashboard({ dateRange: 'All', page: 1, limit: 20 });
  const t1 = performance.now();
  console.log(`Call 1 Duration: ${(t1 - t0).toFixed(2)} ms`);
  console.log('KPI Metrics:', res1.kpis);
  console.log('Pipeline Stages:', res1.workflowSummary.pipeline.stages);

  console.log('\n=== CALL 2 (Cached & Inflight Deduplicated Read) ===');
  const t2 = performance.now();
  const res2 = await getOTDDashboard({ dateRange: 'All', page: 1, limit: 20 });
  const t3 = performance.now();
  console.log(`Call 2 Duration: ${(t3 - t2).toFixed(2)} ms`);

  console.log('\n=== CONCURRENT CALLS TEST (5 parallel requests) ===');
  const t4 = performance.now();
  await Promise.all([
    getOTDDashboard({ dateRange: 'All', page: 1, limit: 20 }),
    getOTDDashboard({ dateRange: 'All', page: 1, limit: 20 }),
    getOTDDashboard({ dateRange: 'All', page: 1, limit: 20 }),
    getOTDDashboard({ dateRange: 'All', page: 1, limit: 20 }),
    getOTDDashboard({ dateRange: 'All', page: 1, limit: 20 }),
  ]);
  const t5 = performance.now();
  console.log(`5 Concurrent Requests Total Duration: ${(t5 - t4).toFixed(2)} ms (Average: ${((t5 - t4) / 5).toFixed(2)} ms/req)`);
}

run().catch(console.error);

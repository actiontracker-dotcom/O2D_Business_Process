const fs = require('fs');
const { performance } = require('perf_hooks');

// Load .env.local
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

async function runProfile() {
  console.log('=== STARTING PROFILE FOR getOTDDashboard ===');
  const t0 = performance.now();

  const { getOTDDashboard } = await import('./src/lib/otdDashboard/otdDashboardService.js');
  const tImport = performance.now();
  console.log(`Module import took: ${(tImport - t0).toFixed(2)} ms`);

  const tApiStart = performance.now();
  const result = await getOTDDashboard({ dateRange: 'All', page: 1, limit: 20 });
  const tApiEnd = performance.now();

  console.log(`\n=== getOTDDashboard TOTAL DURATION: ${(tApiEnd - tApiStart).toFixed(2)} ms ===`);
  console.log('KPIs:', result.kpis);
}

runProfile().catch(console.error);

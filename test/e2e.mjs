// End-to-end check: dev server + desktop page + simulated phone in Chromium.
// RELAY=ws://127.0.0.1:8787 runs it against another relay (e.g. `wrangler dev`
// of the real Cloudflare worker) instead of the dev server's stand-in.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const port = 8099;
const relay = process.env.RELAY;
const q = relay ? `relay=${encodeURIComponent(relay)}` : '';
const server = spawn('node', ['dev-server/server.js'], { env: { ...process.env, PORT: port }, stdio: 'inherit' });
await new Promise((r) => setTimeout(r, 600));
const browser = await chromium.launch();
let ok = false;
try {
  const host = await (await browser.newContext()).newPage();
  host.on('console', (m) => console.log('[host]', m.text()));
  await host.goto(`http://localhost:${port}/?${q}`);
  await host.waitForFunction(() => window.__room && document.querySelector('#qr svg'), null, { timeout: 15000 });
  const room = await host.evaluate(() => window.__room);
  const phoneUrl = await host.locator('#url a').getAttribute('href');
  console.log('room', room, phoneUrl);

  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  phone.on('console', (m) => console.log('[phone]', m.text()));
  await phone.goto(`${phoneUrl}&sim`);
  await host.waitForFunction(() => window.__stats.connected, null, { timeout: 15000 });
  await phone.click('#go');
  await host.waitForFunction(() => window.__stats.samples > 200 && window.__stats.rtt != null && window.__stats.swings >= 2, null, { timeout: 15000 });
  const s = await host.evaluate(() => window.__stats);
  console.log(JSON.stringify({ ...s, hello: undefined }));

  // Reload the phone page: it should rejoin the same room and reconnect.
  await phone.reload();
  await phone.click('#go');
  const before = s.samples;
  await host.waitForFunction((b) => window.__stats.connected && window.__stats.samples > b + 60, before, { timeout: 20000 });
  console.log('reconnect after phone reload: ok');

  await host.screenshot({ path: 'test/host.png' });
  await phone.screenshot({ path: 'test/phone.png' });
  ok = s.samples > 200 && s.dropped / s.samples < 0.05;
} finally {
  await browser.close();
  server.kill();
}
console.log(ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);

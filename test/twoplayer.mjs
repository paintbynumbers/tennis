// Two-player check: two desktop pages meet in the dev server's lobby stand-in,
// one challenges the other, the WebRTC link opens, and a point is played: the
// challenger serves, the other returns, the challenger misses. Both screens
// must call the point the same way. Then one leaves and the other is back to
// practising. (No phones: the pages' test hooks swing for them.)
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const port = 8098;
const server = spawn('node', ['dev-server/server.js'], { env: { ...process.env, PORT: port }, stdio: 'inherit' });
await new Promise((r) => setTimeout(r, 600));
const browser = await chromium.launch();
let ok = false;
const errors = [];
const check = (cond, msg) => { if (!cond) throw new Error(msg); };
try {
  const open = async (tag) => {
    const page = await (await browser.newContext({ viewport: { width: 1280, height: 760 } })).newPage();
    page.on('console', (m) => { if (/match:|error/i.test(m.text())) console.log(`[${tag}]`, m.text()); });
    page.on('pageerror', (e) => { console.log(`[${tag} error]`, e.message); errors.push(e.message); });
    await page.goto(`http://localhost:${port}/`);
    await page.waitForFunction(() => window.__practice?.online);
    return page;
  };
  const a = await open('anna'), b = await open('ben');
  await a.click('#lobbybtn');
  await a.fill('#tp-name', 'anna');
  await a.click('#lobby [data-a=online]');
  await b.evaluate(() => window.__practice.online.tp.goOnline('ben'));
  await a.waitForFunction(() => window.__practice.online.tp.players.some((p) => p.name === 'BEN' && p.status === 'available'), null, { timeout: 10000 });
  await a.screenshot({ path: 'test/lobby.png' });
  await a.click('#lobby [data-a=challenge]');
  await b.waitForFunction(() => document.querySelector('#lobby [data-a=accept]'), null, { timeout: 10000 });
  check(await b.evaluate(() => !document.getElementById('lobby').hidden), 'a challenge should open the lobby panel');
  await b.click('#lobby [data-a=accept]');
  const t0 = Date.now();
  for (const p of [a, b]) await p.waitForFunction(() => window.__practice.online.tp.playing, null, { timeout: 30000 });
  console.log(`link open after ${Date.now() - t0} ms`);
  for (const p of [a, b]) check(await p.evaluate(() => document.getElementById('balls').value === 'online' && !document.getElementById('score').hidden), 'both should be in a two-player match');
  check(await a.evaluate(() => window.__practice.online.opp.name) === 'BEN' && await b.evaluate(() => window.__practice.online.opp.name) === 'ANNA', 'names');

  const n0 = { a: await a.evaluate(() => window.__practice.results.length), b: await b.evaluate(() => window.__practice.results.length) };
  // Anna (the challenger) serves.
  await a.waitForFunction(() => window.__practice.rally?.kind === 'serve' && window.__practice.rally.phase === 'ready', null, { timeout: 15000 });
  await b.waitForFunction(() => window.__practice.rally?.kind === 'cpuserve', null, { timeout: 15000 });
  await a.waitForTimeout(900);
  await a.evaluate(() => window.__practice.toss(1.1));
  await b.waitForFunction(() => window.__practice.rally?.remote && window.__practice.rally.phase === 'cputoss', null, { timeout: 5000 });
  await a.evaluate(() => window.__practice.perfectServe(2.35));
  // Ben gets the serve and returns it.
  await b.waitForFunction(() => window.__practice.rally?.cpuServe && window.__practice.rally.phase === 'incoming', null, { timeout: 5000 });
  await b.screenshot({ path: 'test/twoplayer-return.png' });
  await b.evaluate(() => window.__practice.perfectSwing('forehand', { lift: 1 }));
  const bShot = await b.evaluate(() => window.__practice.rally.shot);
  console.log('ben returns:', JSON.stringify(bShot));
  check(await b.evaluate(() => window.__practice.rally.hit), 'ben should hit the serve');
  // Anna sees it coming and lets it go by: Ben's point, called by Anna's screen.
  await a.waitForFunction(() => window.__practice.rally?.phase === 'incoming' && window.__practice.rally.cpu && !window.__practice.rally.cpuServe, null, { timeout: 5000 });
  await a.screenshot({ path: 'test/twoplayer.png' });
  await a.waitForFunction((n) => window.__practice.results.length > n, n0.a, { timeout: 8000 });
  await b.waitForFunction((n) => window.__practice.results.length > n, n0.b, { timeout: 8000 });
  const sa = await a.evaluate((n) => ({ r: window.__practice.results.slice(n), call: document.getElementById('score-call').textContent, pts: window.__practice.match().points }), n0.a);
  const sb = await b.evaluate((n) => ({ r: window.__practice.results.slice(n), call: document.getElementById('score-call').textContent, pts: window.__practice.match().points }), n0.b);
  await a.waitForTimeout(500);
  console.log('anna:', JSON.stringify(sa), ' ben:', JSON.stringify(sb));
  check(sa.r.join() === 'MISS' && sb.r.join() === 'MISS', 'one point, called once on each screen');
  check(sa.call === '0-15' && sb.call === '15-0', 'both screens should show the point for Ben');

  // A first-serve fault: the receiver calls it, the server serves again.
  await a.waitForFunction(() => window.__practice.rally?.kind === 'serve' && window.__practice.rally.phase === 'ready', null, { timeout: 15000 });
  await a.waitForTimeout(900);
  await a.evaluate(() => window.__practice.toss(1.1));
  await a.evaluate(() => window.__practice.perfectServe(2.35, { faceTilt: 60 }));   // wide open face: long
  await a.waitForFunction(() => window.__practice.rally?.phase === 'done', null, { timeout: 8000 });
  await a.waitForFunction(() => window.__practice.rally?.kind === 'serve' && window.__practice.rally.phase === 'ready', null, { timeout: 15000 });
  const second = await a.evaluate(() => document.getElementById('result').textContent);
  console.log('after a long serve, anna sees:', second);
  check(second === 'SECOND SERVE', 'a long first serve should be a fault, then a second serve');

  // Ben leaves: Anna is back to what was on before.
  await b.evaluate(() => window.__practice.online.tp.leave());
  await a.waitForFunction(() => document.getElementById('balls').value !== 'online', null, { timeout: 10000 });
  const after = await a.evaluate(() => ({ mode: document.getElementById('balls').value, note: document.querySelector('#lobby .tp-note')?.textContent }));
  console.log('after ben left:', JSON.stringify(after));
  check(after.mode === 'ground' && /BEN left/.test(after.note), 'anna should be told and go back to practice');
  ok = errors.length === 0;
} finally {
  await browser.close();
  server.kill();
}
console.log(ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);

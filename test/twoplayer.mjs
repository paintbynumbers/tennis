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
// A TURN login that leads nowhere: the links must still go direct, and use it only as a fallback.
const server = spawn('node', ['dev-server/server.js'], { env: { ...process.env, PORT: port, TURN_URLS: 'turn:127.0.0.1:9', TURN_USER: 'test', TURN_PASS: 'test' }, stdio: 'inherit' });
await new Promise((r) => setTimeout(r, 600));
const browser = await chromium.launch();
let ok = false;
const errors = [];
// Toss as soon as the server has walked to the serving spot.
const tossWhenReady = (p) => p.waitForFunction(() => { window.__practice.toss(1.1); return window.__practice.rally?.phase === 'toss'; }, null, { timeout: 10000, polling: 100 });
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
  const first = await a.evaluate(() => ({ try: window.__practice.online.tp.link.try, turnOn: window.__practice.online.tp.link.turnOn }));
  console.log('match link:', JSON.stringify(first));
  check(first.try === 1 && !first.turnOn, 'the match link should go direct first, without TURN');
  check(await a.evaluate(() => window.__practice.online.opp.name) === 'BEN' && await b.evaluate(() => window.__practice.online.opp.name) === 'ANNA', 'names');

  const n0 = { a: await a.evaluate(() => window.__practice.results.length), b: await b.evaluate(() => window.__practice.results.length) };
  // Anna (the challenger) serves.
  await a.waitForFunction(() => window.__practice.rally?.kind === 'serve' && window.__practice.rally.phase === 'ready', null, { timeout: 15000 });
  await b.waitForFunction(() => window.__practice.rally?.kind === 'cpuserve', null, { timeout: 15000 });
  await tossWhenReady(a);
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
  await tossWhenReady(a);
  await a.evaluate(() => window.__practice.perfectServe(2.35, { faceTilt: 60 }));   // wide open face: long
  await a.waitForFunction(() => window.__practice.rally?.phase === 'done', null, { timeout: 8000 });
  await a.waitForFunction(() => window.__practice.rally?.kind === 'serve' && window.__practice.rally.phase === 'ready', null, { timeout: 15000 });
  const second = await a.evaluate(() => document.getElementById('result').textContent);
  console.log('after a long serve, anna sees:', second);
  check(second === 'SECOND SERVE', 'a long first serve should be a fault, then a second serve');

  // Phone link: direct (STUN) first; TURN only after a direct try that doesn't connect.
  {
    const scr = await (await browser.newContext()).newPage();
    scr.on('pageerror', (e) => { console.log('[screen error]', e.message); errors.push(e.message); });
    await scr.goto(`http://localhost:${port}/`);
    await scr.waitForFunction(() => document.querySelector('#url a'), null, { timeout: 15000 });
    const phone = await (await browser.newContext()).newPage();
    await phone.goto(`${await scr.locator('#url a').getAttribute('href')}&sim`);
    await scr.waitForFunction(() => window.__stats.connected, null, { timeout: 15000 });
    const direct = await scr.evaluate(() => window.__practice.phoneLink.usingTurn);
    console.log('phone link, first try uses TURN:', direct);
    check(direct === false, 'the phone link should connect without TURN first');
    await phone.close(); await scr.close();
    // Now the direct try can't connect (both sides drop the other's addresses): it falls back to TURN.
    const scr2 = await (await browser.newContext()).newPage();
    const block = async (p) => p.addInitScript(() => { window.__blockDirect = true; });
    await block(scr2);
    await scr2.goto(`http://localhost:${port}/`);
    await scr2.waitForFunction(() => document.querySelector('#url a'), null, { timeout: 15000 });
    const phone2 = await (await browser.newContext()).newPage();
    await block(phone2);
    await phone2.goto(`${await scr2.locator('#url a').getAttribute('href')}&sim`);
    await scr2.waitForFunction(() => window.__practice.phoneLink.usingTurn && window.__stats.connected, null, { timeout: 30000 });
    console.log('phone link: direct try blocked -> second try with TURN');
    await phone2.close(); await scr2.close();
  }

  // Ben leaves: Anna is back to what was on before.
  await b.evaluate(() => window.__practice.online.tp.leave());
  await a.waitForFunction(() => document.getElementById('balls').value !== 'online', null, { timeout: 10000 });
  const after = await a.evaluate(() => ({ mode: document.getElementById('balls').value, note: document.querySelector('#lobby .tp-note')?.textContent }));
  console.log('after ben left:', JSON.stringify(after));
  check(after.mode === 'ground' && /BEN left/.test(after.note), 'anna should be told and go back to practice');
  // Match link fallback: when the direct try can't connect, the host tries again with TURN.
  {
    for (const p of [a, b]) await p.evaluate(() => { window.__blockDirect = true; });
    await a.waitForFunction(() => window.__practice.online.tp.players.some((p) => p.name === 'BEN' && p.status === 'available'), null, { timeout: 10000 });
    await a.evaluate(() => window.__practice.online.tp.challenge('BEN'));
    await b.waitForFunction(() => document.querySelector('#lobby [data-a=accept]'), null, { timeout: 10000 });
    await b.click('#lobby [data-a=accept]');
    const t1 = Date.now();
    for (const p of [a, b]) await p.waitForFunction(() => window.__practice.online.tp.playing, null, { timeout: 45000 });
    const l = await a.evaluate(() => ({ try: window.__practice.online.tp.link.try, turnOn: window.__practice.online.tp.link.turnOn }));
    console.log(`match link with the direct try blocked: open after ${Date.now() - t1} ms`, JSON.stringify(l));
    check(l.try === 2 && l.turnOn, 'a match link that cannot go direct should fall back to a TURN try');
  }
  ok = errors.length === 0;
} finally {
  await browser.close();
  server.kill();
}
console.log(ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);

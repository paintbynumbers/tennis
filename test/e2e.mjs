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
const errors = [];
try {
  const pair = async (path) => {
    const host = await (await browser.newContext()).newPage();
    host.on('console', (m) => console.log('[host]', m.text()));
    host.on('pageerror', (e) => { console.log('[host error]', e.message); errors.push(e.message); });
    await host.goto(`http://localhost:${port}/${path}?${q}`);
    await host.waitForFunction(() => document.querySelector('#qr svg') && document.querySelector('#url a'), null, { timeout: 15000 });
    const phoneUrl = await host.locator('#url a').getAttribute('href');
    const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    phone.on('pageerror', (e) => { console.log('[phone error]', e.message); errors.push(e.message); });
    await phone.goto(`${phoneUrl}&sim`);
    await host.waitForFunction(() => window.__stats.connected, null, { timeout: 15000 });
    await phone.click('#go');
    return { host, phone, phoneUrl };
  };

  // 1. Sensor check page: raw stream.
  {
    const { host, phone } = await pair('sensors.html');
    await host.waitForFunction(() => window.__stats.samples > 150 && window.__stats.rtt != null, null, { timeout: 15000 });
    const s = await host.evaluate(() => window.__stats);
    console.log('sensors:', JSON.stringify({ samples: s.samples, dropped: s.dropped, rtt: s.rtt, route: s.route }));
    if (s.dropped / s.samples > 0.05) throw new Error('too many dropped samples');
    await host.close(); await phone.close();
  }

  // 2. Practice court: swings detected, calibration, a perfect hit lands in.
  const { host, phone } = await pair('');
  await phone.click('#cal');
  await host.waitForFunction(() => window.__practice.swings.length >= 2, null, { timeout: 15000 });
  const swings = await host.evaluate(() => window.__practice.swings.map((s) => ({ type: s.type, speedDeg: Math.round(s.speedDeg), faceTilt: Math.round(s.faceTilt), faceYaw: Math.round(s.faceYaw), lift: +s.lift.toFixed(1) })));
  console.log('swings:', JSON.stringify(swings));
  if (!swings.every((s) => s.type === 'forehand' && s.speedDeg > 800)) throw new Error('swing detection wrong');

  // Stop the simulated phone's own swings from interfering, then hit perfect shots.
  await phone.close();
  const results = [];
  for (let i = 0; i < 3; i++) {
    const n = await host.evaluate(() => window.__practice.results.length);
    await host.evaluate(() => window.__practice.perfectSwing());
    await host.waitForFunction((k) => window.__practice.results.length > k, n, { timeout: 15000 });
    const r = await host.evaluate(() => ({ result: window.__practice.results.at(-1), shot: { ...window.__practice.rally.shot, bounce: window.__practice.bounces.at(-1), from: window.__practice.rally.from }, cross: window.__practice.rally.crossP }));
    console.log('perfect swing ->', r.result, JSON.stringify(r.shot), 'contact height', r.cross[1].toFixed(2));
    results.push(r.result);
    if (i === 0) await host.screenshot({ path: 'test/practice.png' });
  }
  if (!results.every((r) => r === 'IN' || r === 'DEEP')) throw new Error('perfect swings should land in');
  // Shot info card: four words about the swing, no numbers.
  {
    const card = await host.evaluate(() => ({ rows: window.__practice.info.last, text: document.getElementById('info').innerText }));
    console.log('info card:', JSON.stringify(card.rows));
    if (JSON.stringify(card.rows) !== JSON.stringify([['Stroke', 'Forehand'], ['Timing', 'perfect'], ['Direction', 'up'], ['Face', 'neutral'], ['Speed', 'normal']]) || /\d/.test(card.text)) throw new Error('shot info card should show stroke, direction, face and speed without numbers');
    await host.screenshot({ path: 'test/info-hit.png' });
    const timing = await host.evaluate(async () => {
      const { swingCard } = await import('./js/shotinfo.js');
      const s = { type: 'forehand', speed: 16, faceTilt: 0, lift: 0, hasOrientation: true };
      return [-0.12, 0.01, 0.12].map((dt) => swingCard(s, 'forehand', dt)[1][1]).concat([swingCard(s, 'flat serve').some(([k]) => k === 'Timing')]);
    });
    console.log('info timing:', JSON.stringify(timing));
    if (JSON.stringify(timing) !== '["early","perfect","late",false]') throw new Error('info card timing should read early / perfect / late (none on a serve)');
  }

  // Tuning panel: a slider changes the setting, survives a reload, and Reset restores it.
  {
    await host.click('#tunebtn');
    // First slider: how long the info card stays up.
    await host.locator('#tune input[type=range]').first().fill('10');
    if (await host.evaluate(() => window.__practice.TUNE.infoShow) !== 10) throw new Error('info show time slider did not apply');
    await host.click('#tune [data-a=reset]');
    const slider = host.locator('#tune input[type=range]').nth(1);
    await slider.fill('0.3');
    const v = await host.evaluate(() => window.__practice.TUNE.timingWindow);
    if (v !== 0.3) throw new Error(`tuning slider did not apply (${v})`);
    const stored = await host.evaluate(() => localStorage.getItem('tennis.tune.v2'));
    console.log('tuning saved:', stored);
    if (!stored.includes('timingWindow')) throw new Error('tuning not saved');
    await host.click('#tune [data-a=reset]');
    if (await host.evaluate(() => window.__practice.TUNE.timingWindow) !== 0.2) throw new Error('reset failed');
    await host.screenshot({ path: 'test/tuning.png' });
    await host.click('#tune [data-a=close]');
  }

  // A slice: open face (25 degrees), slightly downward swing.
  {
    const n = await host.evaluate(() => window.__practice.results.length);
    await host.evaluate(() => window.__practice.perfectSwing('forehand', { faceTilt: 25, lift: -1 }));
    await host.waitForFunction((k) => window.__practice.results.length > k, n, { timeout: 15000 });
    const r = await host.evaluate(() => ({ result: window.__practice.results.at(-1), shot: window.__practice.rally.shot }));
    console.log('perfect slice ->', r.result, JSON.stringify(r.shot));
    if (r.shot.topspin >= -40 || !['IN', 'DEEP'].includes(r.result)) throw new Error('an open-face swing should be a slice that lands in');
  }
  // Low to high with an open face: a high ball that clears the net well and lands in.
  {
    const n = await host.evaluate(() => window.__practice.results.length);
    await host.evaluate(() => window.__practice.perfectSwing('forehand', { faceTilt: 20, lift: 3 }));
    await host.waitForFunction((k) => window.__practice.results.length > k, n, { timeout: 15000 });
    const r = await host.evaluate(() => ({ result: window.__practice.results.at(-1), shot: window.__practice.rally.shot }));
    console.log('high ball ->', r.result, JSON.stringify(r.shot));
    if (!r.shot.high || r.shot.topspin < 0 || !['IN', 'DEEP'].includes(r.result)) throw new Error('an open face swung low to high should be a high topspin ball that lands in');
  }
  // Closed face on a topspin swing: more topspin, still over the net.
  {
    const n = await host.evaluate(() => window.__practice.results.length);
    await host.evaluate(() => window.__practice.perfectSwing('forehand', { faceTilt: -15, lift: 1 }));
    await host.waitForFunction((k) => window.__practice.results.length > k, n, { timeout: 15000 });
    const r = await host.evaluate(() => ({ result: window.__practice.results.at(-1), shot: window.__practice.rally.shot }));
    console.log('closed-face topspin ->', r.result, JSON.stringify(r.shot));
    if (r.shot.topspin < 200 || !['IN', 'DEEP'].includes(r.result)) throw new Error('a closed-face swing should be heavy topspin that lands in');
  }
  // A badly closed face still goes into the net.
  {
    const n = await host.evaluate(() => window.__practice.results.length);
    await host.evaluate(() => window.__practice.perfectSwing('forehand', { faceTilt: -35, lift: 0 }));
    await host.waitForFunction((k) => window.__practice.results.length > k, n, { timeout: 15000 });
    const r = await host.evaluate(() => ({ result: window.__practice.results.at(-1), shot: window.__practice.rally.shot }));
    console.log('badly closed face ->', r.result, JSON.stringify(r.shot));
    if (r.result !== 'NET') throw new Error('a badly closed face should hit the net');
    const t = await host.evaluate(() => JSON.stringify(window.__practice.info.last));
    console.log('info card (net):', t);
    if (!t.includes('["Face","closed"]') || !t.includes('["Direction","neutral"]')) throw new Error('the info card should show a closed face on a level swing');
  }

  // Racket position counts: aimed at the ball it hits, a smash at a ground ball misses.
  {
    const n = await host.evaluate(() => window.__practice.results.length);
    await host.evaluate(() => window.__practice.perfectSwing('forehand', { lift: 0, shaft: 'ball' }));
    await host.waitForFunction((k) => window.__practice.results.length > k, n, { timeout: 15000 });
    const hit = await host.evaluate(() => window.__practice.rally.hit);
    await host.evaluate(() => window.__practice.perfectSwing('smash', { shaft: [0, 1, 0] }));
    const r = await host.evaluate(() => ({ hit: window.__practice.rally.hit, miss: window.__practice.lastMiss }));
    console.log('racket at the ball -> hit', hit, '; smash at a ground ball ->', JSON.stringify(r));
    if (!hit || r.hit || !r.miss) throw new Error('racket position should decide hit or miss');
    const t = await host.evaluate(() => JSON.stringify(window.__practice.info.last));
    console.log('info card (miss):', t);
    if (!t.includes('["Stroke","Smash"]')) throw new Error('the info card should show a missed swing too');
    await host.screenshot({ path: 'test/info-miss.png' });
  }

  // Match vs computer: you serve first; a good serve is returned. Then the computer serves and you return it.
  await host.selectOption('#balls', 'rally');
  await host.evaluate(() => { window.__practice.TUNE.cpuError = 0; window.__practice.TUNE.cpuFault = 0; });
  {
    await host.waitForFunction(() => window.__practice.rally?.kind === 'serve' && window.__practice.rally.phase === 'ready', null, { timeout: 15000 });
    await host.waitForTimeout(800);   // walk to the serving spot
    await host.evaluate(() => window.__practice.toss(1.1));
    await host.evaluate(() => window.__practice.perfectServe(2.35));
    await host.waitForFunction(() => window.__practice.rally.cpu || window.__practice.rally.phase === 'done', null, { timeout: 15000 });
    const r = await host.evaluate(() => ({ phase: window.__practice.rally.phase, cpu: !!window.__practice.rally.cpu, last: window.__practice.results.at(-1) }));
    console.log('match: your serve ->', JSON.stringify(r));
    if (!r.cpu || r.phase !== 'incoming') throw new Error('the computer should return a good serve');
    const score = await host.evaluate(() => ({ text: document.getElementById('score-call').textContent, shown: !document.getElementById('score').hidden }));
    console.log('scoreboard:', JSON.stringify(score));
    if (!score.shown) throw new Error('the scoreboard should show in rally mode');
  }
  {
    await host.evaluate(() => { window.__practice.match().server = 1; });
    await host.waitForFunction(() => window.__practice.rally?.cpuServe && window.__practice.rally.phase === 'incoming', null, { timeout: 30000 });
    await host.evaluate(() => window.__practice.perfectSwing('forehand', { lift: 1 }));
    await host.waitForFunction(() => window.__practice.rally.phase !== 'incoming' || !window.__practice.rally.cpuServe, null, { timeout: 15000 });
    const r = await host.evaluate(() => ({ phase: window.__practice.rally.phase, last: window.__practice.results.at(-1), score: document.getElementById('score-call').textContent }));
    console.log('match: computer serve returned ->', JSON.stringify(r));
    if (!['outgoing', 'cpu'].includes(r.phase)) throw new Error('you should be able to return the computer serve');
  }

  // Serve practice: toss, then a serve at the dropping ball lands in the diagonal box, both sides.
  await host.selectOption('#balls', 'serve');
  const serveExtras = [{}, {}, { faceYaw: 12, pathSideDeg: -25, speed: 12 }];   // last: slice into the corner
  for (let i = 0; i < 3; i++) {
    await host.waitForFunction(() => window.__practice.rally?.kind === 'serve' && window.__practice.rally.phase === 'ready', null, { timeout: 15000 });
    await host.waitForTimeout(600);   // walk to the serving spot
    const n = await host.evaluate(() => window.__practice.results.length);
    await host.evaluate(() => window.__practice.toss(1.1));
    // The panel starts afresh at the toss: nothing left over from the last serve.
    const panel = await host.evaluate(() => ['h-type', 'h-speed', 'h-face', 'h-spin', 'h-ball'].map((id) => document.getElementById(id).textContent).join('|'));
    if (panel !== 'serve|–|–|–|–') throw new Error(`stale swing panel after the toss: ${panel}`);
    await host.evaluate((x) => window.__practice.perfectServe(2.35, x), serveExtras[i]);
    const after = await host.evaluate(() => document.getElementById('h-ball').textContent);
    if (after === '–') throw new Error('the panel should show the serve right away');
    await host.waitForFunction((k) => window.__practice.results.length > k, n, { timeout: 15000 });
    const r = await host.evaluate(() => ({ result: window.__practice.results.at(-1), shot: window.__practice.rally.shot, bounce: window.__practice.bounces.at(-1) }));
    console.log('serve ->', r.result, JSON.stringify(r.shot), 'bounce', JSON.stringify(r.bounce));
    if (r.result !== 'IN') throw new Error('a well-hit serve should land in the service box');
    const t = await host.evaluate(() => JSON.stringify(window.__practice.info.last));
    const want = i === 2 ? 'Slice serve' : 'Flat serve';
    if (!t.includes(want)) throw new Error(`the info card should call it a ${want}: ${t}`);
    if (i === 2) { console.log('info card (serve):', t); await host.screenshot({ path: 'test/info-serve.png' }); }
  }
  // A kick serve: brushing up.
  {
    await host.waitForFunction(() => window.__practice.rally?.kind === 'serve' && window.__practice.rally.phase === 'ready', null, { timeout: 15000 });
    await host.waitForTimeout(600);
    await host.evaluate(() => window.__practice.toss(1.1));
    await host.evaluate(() => window.__practice.perfectServe(2.35, { lift: 4 }));
    const t = await host.evaluate(() => JSON.stringify(window.__practice.info.last));
    console.log('info card (kick):', t);
    if (!t.includes('Kick serve')) throw new Error('a low-to-high serve should be called a kick');
  }
  // The toggle hides the card and is remembered.
  {
    await host.click('#infobtn');
    const r = await host.evaluate(() => ({ shown: document.getElementById('info').classList.contains('show'), stored: localStorage.getItem('tennis.info'), label: document.getElementById('infobtn').textContent }));
    console.log('info toggle:', JSON.stringify(r));
    // Show time is a Tuning setting.
    if (await host.evaluate(() => window.__practice.TUNE.infoShow) !== 6) throw new Error('info card should show for 6 s by default');
    if (r.shown || r.stored !== 'off' || !r.label.includes('off')) throw new Error('the shot info toggle should hide the card and be saved');
    await host.keyboard.press('i');
    if (await host.evaluate(() => localStorage.getItem('tennis.info')) !== 'on') throw new Error('I should toggle shot info back on');
  }

  // High balls: a perfectly timed smash lands in.
  await host.selectOption('#balls', 'high');
  await host.waitForFunction(() => !window.__practice.rally || window.__practice.rally.phase !== 'incoming' || window.__practice.rally.kind === 'high', null, { timeout: 15000 });
  for (let i = 0; i < 2; i++) {
    // Wait for a high ball to be on its way.
    await host.waitForFunction(() => window.__practice.rally?.phase === 'incoming' && window.__practice.rally.kind === 'high', null, { timeout: 15000 });
    const n = await host.evaluate(() => window.__practice.results.length);
    await host.evaluate(() => window.__practice.perfectSwing());
    await host.waitForFunction((k) => window.__practice.results.length > k, n, { timeout: 15000 });
    const r = await host.evaluate(() => ({ result: window.__practice.results.at(-1), shot: { ...window.__practice.rally.shot, bounce: window.__practice.bounces.at(-1), from: window.__practice.rally.from }, cross: window.__practice.rally.crossP }));
    console.log('perfect smash ->', r.result, JSON.stringify(r.shot), 'contact height', r.cross[1].toFixed(2));
    if (r.shot?.type !== 'smash' || !['IN', 'DEEP'].includes(r.result)) throw new Error('perfect smash should land in');
    if (i === 0) await host.screenshot({ path: 'test/smash.png' });
  }
  // At the net: groundstroke balls are volleyed before they bounce and land in.
  await host.selectOption('#balls', 'ground');
  const fired = await host.evaluate(() => window.__practice.netGesture());
  if (!fired || !(await host.evaluate(() => window.__practice.atNet))) throw new Error('the net rush gesture should send the player to the net');
  for (let i = 0; i < 3; i++) {
    await host.waitForFunction(() => window.__practice.rally?.phase === 'incoming' && window.__practice.rally.kind === 'ground' && window.__practice.rally.volley, null, { timeout: 15000 });
    const n = await host.evaluate(() => window.__practice.results.length);
    await host.evaluate((k) => window.__practice.perfectSwing(k === 1 ? 'backhand' : 'forehand', { shaft: 'ball' }), i);
    await host.waitForFunction((k) => window.__practice.results.length > k, n, { timeout: 15000 });
    const r = await host.evaluate(() => ({ result: window.__practice.results.at(-1), shot: { ...window.__practice.rally.shot, bounce: window.__practice.bounces.at(-1), from: window.__practice.rally.from }, card: window.__practice.info.last }));
    console.log('volley ->', r.result, JSON.stringify(r.shot), JSON.stringify(r.card[0]));
    if (!r.shot.volley || r.shot.from[2] > 4) throw new Error('a ball met at the net should be a volley');
    if (!/volley$/.test(r.card[0][1])) throw new Error('the info card should say volley');
    if (!['IN', 'DEEP'].includes(r.result)) throw new Error('a perfect volley should land in');
    if (i === 0) await host.screenshot({ path: 'test/volley.png' });
  }
  // Back to the baseline: groundstrokes again.
  await host.evaluate(() => window.__practice.netGesture());
  if (await host.evaluate(() => window.__practice.atNet)) throw new Error('the gesture again should return the player to the baseline');
  await host.waitForFunction(() => window.__practice.rally?.phase === 'incoming' && !window.__practice.rally.volley, null, { timeout: 15000 });
  // In a match every point starts from the baseline.
  await host.evaluate(() => window.__practice.setNet(true));
  await host.selectOption('#balls', 'rally');
  await host.waitForFunction(() => !window.__practice.atNet, null, { timeout: 15000 });
  await host.waitForTimeout(300);
  await host.screenshot({ path: 'test/host.png' });
  ok = errors.length === 0;
} finally {
  await browser.close();
  server.kill();
}
console.log(ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);

// Shot info flash: a short card after every serve, hit and miss that says what
// the swing did (timing, face, path, speed), what each of those did to the
// ball (direction, height, spin, pace) and, once the ball lands, why it went
// in or out. Serves also get a small table showing why the serve counted as
// flat, slice or kick. Turned on and off with the "Shot info" button (saved).
import { COURT } from './physics.js';

const RPM = 9.55;   // rad/s -> rpm
const f0 = (x) => Math.abs(x).toFixed(0);
const lr = (deg, l = 'left', r = 'right') => (Math.abs(deg) < 0.5 ? 'straight' : `${f0(deg)}° ${deg > 0 ? l : r}`);
const signed = (x, unit = '°') => `${x >= 0 ? '+' : '−'}${Math.abs(x).toFixed(Math.abs(x) < 10 && x % 1 ? 1 : 0)}${unit}`;
const spinTxt = (w) => (w > 300 ? 'heavy topspin' : w > 60 ? 'topspin' : w < -40 ? 'backspin (slice)' : 'flat') + (Math.abs(w) > 5 ? ` ${f0(w * RPM)} rpm` : '');
const timingTxt = (dt) => (Math.abs(dt) < 0.03 ? 'on time' : `${f0(dt * 1000)} ms ${dt < 0 ? 'early' : 'late'}`);
const pathTxt = (p) => (Math.abs(p) < 3 ? 'level' : `${p > 0 ? 'low to high' : 'high to low'} ${f0(p)}°`);
const tiltTxt = (t) => (Math.abs(t) < 2 ? 'square' : `${t > 0 ? 'open' : 'closed'} ${f0(t)}°`);
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

export function createShotInfo(el, { store, button }) {
  let on = store.get('tennis.info', 'on') !== 'off';
  let timer = 0, current = null;
  const label = () => { if (button) button.firstChild.textContent = `Info: ${on ? 'on' : 'off'} `; };
  label();

  function render() {
    if (!current) return;
    const c = current;
    const rows = c.rows.map(([a, b, d]) => `<tr><th>${esc(a)}</th><td>${esc(b)}</td><td>${esc(d)}</td></tr>`).join('');
    let html = `<div class="si-head ${c.cls}"><b>${esc(c.title)}</b> ${c.sub ? `<span>${esc(c.sub)}</span>` : ''}</div>`;
    if (rows) html += `<table class="si-rows"><tr><th></th><th>You</th><th>Effect on the ball</th></tr>${rows}</table>`;
    if (c.serveTable) {
      html += `<table class="si-type"><tr><th>Type</th><th>Needs</th><th>This serve</th></tr>${c.serveTable.map((r) =>
        `<tr class="${r.picked ? 'picked' : ''}"><th>${r.picked ? '▶ ' : ''}${esc(r.name)}</th><td>${esc(r.needs)}</td><td>${esc(r.got)} ${r.ok == null ? '' : r.ok ? '✓' : '✗'}</td></tr>`).join('')}</table>`;
      if (c.why) html += `<div class="si-why">${esc(c.why)}</div>`;
    }
    if (c.note) html += `<div class="si-note">${esc(c.note)}</div>`;
    if (c.outcome) html += `<div class="si-out ${c.outcome.cls}"><b>${esc(c.outcome.text)}</b>${c.outcome.hint ? ` ${esc(c.outcome.hint)}` : ''}</div>`;
    el.innerHTML = html;
  }
  function hold(ms) {
    clearTimeout(timer);
    if (!on) { el.classList.remove('show'); return; }
    // Sit just above the bottom menu, however many rows it wraps to.
    const menu = document.getElementById('controls');
    if (menu) el.style.bottom = `${innerHeight - menu.getBoundingClientRect().top + 10}px`;
    el.classList.add('show');
    timer = setTimeout(() => el.classList.remove('show'), ms);
  }
  const api = {
    get on() { return on; },
    set(v) { on = v; store.set('tennis.info', on ? 'on' : 'off'); label(); if (!on) { clearTimeout(timer); el.classList.remove('show'); } },
    toggle() { api.set(!on); },
    // A new card (replaces the last one).
    show(card) { current = { ...card }; api.last = current; render(); hold(card.ms || 4200); },
    // The result of the shot on the current card (in, out, net...), with a hint why.
    outcome(text, cls, hint) {
      if (!current || current.outcome) return;
      current.outcome = { text, cls, hint };
      render(); hold(3200);
    },
    clear() { current = null; clearTimeout(timer); el.classList.remove('show'); },
  };
  if (button) button.onclick = () => api.toggle();
  return api;
}

// ---- Card builders (plain data in, card out) ----

// A groundstroke or smash that hit the ball. d: see hitBall() in practice.js.
export function hitCard(d) {
  const kmh = d.speed * 3.6;
  const rows = [
    ['Timing', timingTxt(d.dt), d.smash ? 'little effect on a smash' : Math.abs(d.timingDeg) < 0.5 ? 'no pull or push' : `${d.dt < 0 ? 'pulled' : 'pushed'} ${lr(d.timingDeg)}`],
  ];
  if (d.hasOrientation) {
    rows.push(['Face direction', lr(d.faceYaw), Math.abs(d.faceDeg) < 0.5 ? 'no change to aim' : `aim ${lr(d.faceDeg)}`]);
    const tiltFx = [];
    if (Math.abs(d.faceHeight) >= 0.5) tiltFx.push(`${signed(d.faceHeight)} launch`);
    if (d.closedPenalty < -0.2) tiltFx.push(`${signed(d.closedPenalty)} (closed past ${d.closedSafe}°)`);
    if (Math.abs(d.spinFace) > 5) tiltFx.push(`${d.spinFace > 0 ? 'topspin' : 'backspin'} ${f0(d.spinFace * RPM)} rpm`);
    rows.push(['Face tilt', tiltTxt(d.tilt), tiltFx.join(', ') || 'neutral height']);
  } else rows.push(['Racket face', 'no orientation', 'aim and height neutral']);
  if (!d.smash) {
    const pathFx = [];
    if (Math.abs(d.spinPath) > 5) pathFx.push(`${d.spinPath > 0 ? 'topspin' : 'backspin'} ${f0(d.spinPath * RPM)} rpm`);
    if (d.pathHeight >= 0.5) pathFx.push(`${signed(d.pathHeight)} launch`);
    rows.push(['Swing path', pathTxt(d.path), pathFx.join(', ') || 'little spin (flat)']);
  }
  rows.push(['Racket speed', `${f0(d.speedDeg)} °/s`, `${f0(kmh)} km/h${d.slowed > 0.5 ? ` (−${f0(d.slowed)}% for the height)` : ''}`]);
  const launch = d.elev - d.neutral;
  return {
    cls: 'good',
    title: `${cap(d.type)}${d.high ? ', high ball' : ''}`,
    sub: `${f0(kmh)} km/h · ${spinTxt(d.topspin)} · ${lr(d.heading)} · launch ${d.elev.toFixed(0)}° (${Math.abs(launch) < 0.5 ? 'neutral' : signed(launch) + ' vs neutral'})`,
    rows,
    note: Math.abs(d.centreDeg) >= 1 ? `A neutral swing aims back towards the middle: ${lr(d.centreDeg)} from where you hit it.` : '',
  };
}

// A swing that missed the ball. d: { why: 'early'|'late'|'racket', dt, window, parts, type, speedDeg }
export function missCard(d) {
  const rows = [];
  if (d.why === 'racket') {
    rows.push(['Timing', timingTxt(d.dt), `inside the ±${f0(d.window * 1000)} ms window`]);
    rows.push(['Racket position', d.parts.length ? d.parts.join(', ') : 'too far from the ball', `strings must be within ${d.reach} m of the ball`]);
  } else {
    rows.push(['Timing', timingTxt(d.dt), `outside the ±${f0(d.window * 1000)} ms window`]);
  }
  if (d.type) rows.push(['Swing', `${d.type}, ${f0(d.speedDeg)} °/s`, '']);
  return {
    cls: 'bad',
    title: d.why === 'racket' ? 'Missed: racket not at the ball' : `Missed: ${d.why === 'early' ? 'too early' : 'too late'}`,
    sub: d.serve ? 'serve' : '',
    rows,
    note: d.why === 'racket' ? 'The racket as drawn has to meet the ball. Point the phone where the ball is at contact.'
      : d.why === 'early' ? 'Wait for the ball to reach the contact point beside you.' : 'Start the swing a little sooner.',
  };
}

export function noSwingCard() {
  return { cls: 'bad', title: 'Missed: no swing', sub: '', rows: [], note: 'No swing was detected while the ball passed. Swing faster than the start threshold (Tuning → Swing detection).' };
}

// A serve. d: see serveSwing() in practice.js.
export function serveCard(d, T) {
  const kickPath = (T.kickFrom - T.serveSpin) / (T.pathSpin * 0.5);
  const sliceAcross = T.sliceFrom / T.serveSideSpin;
  const isKick = d.topspin > T.kickFrom, isSlice = !isKick && Math.abs(d.side) > T.sliceFrom;
  const type = isKick ? 'Kick' : isSlice ? 'Slice' : 'Flat';
  const rows = [
    ['Contact height', `${d.contactH.toFixed(1)} m`, d.contactH < 2.1 ? 'low: hit higher, at the top of the toss' : 'good'],
    ['Swing path', pathTxt(d.path), d.path > 0 ? `topspin ${f0(d.topspin * RPM)} rpm` : `base topspin ${f0(d.topspin * RPM)} rpm`],
    ['Across the ball', Math.abs(d.pathSideDeg) < 1 ? 'straight through' : `${f0(d.pathSideDeg)}° to the ${d.pathSideDeg > 0 ? 'right' : 'left'}`,
      Math.abs(d.side) > 5 ? `sidespin ${f0(d.side * RPM)} rpm, curves ${d.side > 0 ? 'left' : 'right'}` : 'no curve'],
    ['Face direction', lr(d.faceYaw), `aims at the ${d.spot}`],
    ['Face tilt', tiltTxt(d.tilt), Math.abs(d.depth) < 0.05 ? 'neutral depth' : `${Math.abs(d.depth).toFixed(1)} m ${d.depth > 0 ? 'longer' : 'shorter'}`],
    ['Racket speed', `${f0(d.speedDeg)} °/s`, `${f0(d.speed * 3.6)} km/h${d.kickSlow > 0.5 ? ` (−${f0(d.kickSlow)}% for kick)` : ''}${d.scatter > 0.05 ? `, spread ±${d.scatter.toFixed(1)} m` : ''}`],
  ];
  const serveTable = [
    { name: 'Kick', needs: `topspin over ${f0(T.kickFrom * RPM)} rpm (path ≥ ${f0(kickPath)}° low to high)`, got: `${f0(d.topspin * RPM)} rpm`, ok: isKick, picked: isKick },
    { name: 'Slice', needs: `sidespin over ${f0(T.sliceFrom * RPM)} rpm (≥ ${f0(sliceAcross)}° across)`, got: `${f0(Math.abs(d.side) * RPM)} rpm`, ok: Math.abs(d.side) > T.sliceFrom, picked: isSlice },
    { name: 'Flat', needs: 'neither of the above', got: '', ok: null, picked: !isKick && !isSlice },
  ];
  const why = isKick ? `Kick: your ${f0(d.path)}° upward brush gave enough topspin${Math.abs(d.side) > T.sliceFrom ? ' (kick wins over slice when both apply)' : ''}.`
    : isSlice ? `Slice: you swung ${f0(Math.abs(d.pathSideDeg))}° across the ball, not enough upward brush for a kick.`
      : `Flat: path ${f0(d.path)}° up (needs ${f0(kickPath)}°) and ${f0(Math.abs(d.pathSideDeg))}° across (needs ${f0(sliceAcross)}°).`;
  return {
    cls: 'good', ms: 5500,
    title: `${type} serve`,
    sub: `${f0(d.speed * 3.6)} km/h · to the ${d.spot} · topspin ${f0(d.topspin * RPM)} rpm${Math.abs(d.side) > 5 ? `, sidespin ${f0(Math.abs(d.side) * RPM)} rpm` : ''}`,
    rows, serveTable, why,
  };
}

// Why a hit landed where it did. shot = rally.shot (with .info), bounce = [x, z] or null.
export function hitOutcomeHint(result, shot, bounce) {
  const i = shot?.info;
  if (!i) return '';
  if (result === 'NET') {
    const fix = i.closedPenalty < -0.5 ? `the face was closed past ${i.closedSafe}°, open it a little` : 'open the face a little or swing more low to high';
    return `Launch ${i.elev.toFixed(0)}° was too low to clear the net: ${fix}.`;
  }
  if (result === 'OUT' && bounce) {
    const [x, z] = bounce;
    const wide = Math.abs(x) - COURT.singlesHalfWidth, long = -z - COURT.halfLength;
    if (wide > 0 && wide >= long) {
      const cause = Math.abs(i.timingDeg) >= Math.abs(i.faceDeg)
        ? `timing (${timingTxt(i.dt)}) sent it ${lr(i.timingDeg)}` : `the face turned ${lr(i.faceYaw)} aimed it ${lr(i.faceDeg)}`;
      return `${wide.toFixed(1)} m wide ${x < 0 ? 'left' : 'right'}: ${cause}.`;
    }
    if (long > 0) {
      const cause = i.elev - i.neutral > 2 ? `launch was ${(i.elev - i.neutral).toFixed(0)}° above neutral (open face or steep path)`
        : i.topspin < 60 ? 'too much pace with little topspin: swing more low to high to bring it down' : 'too much pace';
      return `${long.toFixed(1)} m long: ${cause}.`;
    }
  }
  if ((result === 'IN' || result === 'DEEP') && bounce) {
    const past = -bounce[1] - COURT.serviceLine;
    return past >= 0 ? `Bounced ${past.toFixed(1)} m past the service line.` : `Short: ${(-past).toFixed(1)} m inside the service line.`;
  }
  return '';
}

// Why a serve went in or not. side: +1 deuce, -1 ad (the server's side).
export function serveOutcomeHint(result, shot, bounce, side) {
  const i = shot?.info;
  if (!i) return '';
  if (result === 'NET' && (!bounce || bounce[1] > 0)) return `Into the net: hit higher (contact ${i.contactH.toFixed(1)} m), open the face a little or brush up for kick.`;
  if (!bounce) return '';
  const [x, z] = bounce;
  const long = -z - COURT.serviceLine, wide = Math.abs(x) - COURT.singlesHalfWidth, wrongSide = x * -side < 0;
  const parts = [];
  if (long > 0) parts.push(`${long.toFixed(1)} m long${i.tilt > 3 ? ` (face open ${f0(i.tilt)}°)` : i.scatter > 0.3 ? ' (fast serves scatter)' : ''}`);
  if (wide > 0) parts.push(`${wide.toFixed(1)} m wide${Math.abs(i.side) > 40 ? ' (slice curve)' : ''}`);
  if (wrongSide) parts.push('across the centre line (face turned too far)');
  return parts.length ? parts.join(', ') + '.' : '';
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

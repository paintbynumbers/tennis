// Shot info flash: a short card after every serve, hit and miss with four
// words about the swing, no numbers: the stroke, the timing (early, perfect,
// late; not on serves), which way the racket
// travelled (up, neutral, down), the face (open, closed, neutral) and how fast
// it moved (slow, normal, fast). Turned on and off with the "Info" button or I (saved).

// Where "neutral" and "normal" end.
export const INFO_LIMITS = {
  path: 5,       // degrees of swing path up or down
  face: 5,       // degrees of face open or closed
  slow: 11,      // rad/s racket speed below this is slow (≈ 630°/s)
  fast: 17,      // rad/s above this is fast (≈ 975°/s)
  perfect: 0.03, // s either side of the ideal contact that counts as perfect timing
};

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// The card for one swing. stroke: what to call it (defaults to the swing type).
// dt: seconds from the ideal contact (- early, + late); a serve has none, so no timing row.
export function swingCard(s, stroke = s.type, dt = null) {
  const L = INFO_LIMITS;
  const path = s.pathDeg ?? (s.lift || 0) * 10;
  const tilt = s.faceTilt || 0;
  return [
    ['Stroke', cap(stroke)],
    ...(dt == null ? [] : [['Timing', Math.abs(dt) < L.perfect ? 'perfect' : dt < 0 ? 'early' : 'late']]),
    ['Direction', path > L.path ? 'up' : path < -L.path ? 'down' : 'neutral'],
    ['Face', !s.hasOrientation ? 'neutral' : tilt > L.face ? 'open' : tilt < -L.face ? 'closed' : 'neutral'],
    ['Speed', s.speed < L.slow ? 'slow' : s.speed > L.fast ? 'fast' : 'normal'],
  ];
}

export function createShotInfo(el, { store, button, showFor = () => 6 }) {
  let on = store.get('tennis.info', 'on') !== 'off';
  let timer = 0;
  const label = () => { if (button) button.firstChild.textContent = `Info: ${on ? 'on' : 'off'} `; };
  label();
  const hide = () => { clearTimeout(timer); el.classList.remove('show'); };
  const api = {
    get on() { return on; },
    set(v) { on = v; store.set('tennis.info', on ? 'on' : 'off'); label(); if (!on) hide(); },
    toggle() { api.set(!on); },
    show(rows) {
      api.last = rows;
      el.innerHTML = rows.map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join('');
      clearTimeout(timer);
      if (!on) { el.classList.remove('show'); return; }
      // Sit just above the bottom menu, however many rows it wraps to.
      const menu = document.getElementById('controls');
      if (menu) el.style.bottom = `${innerHeight - menu.getBoundingClientRect().top + 10}px`;
      el.classList.add('show');
      timer = setTimeout(() => el.classList.remove('show'), showFor() * 1000);
    },
    clear: hide,
  };
  if (button) button.onclick = () => api.toggle();
  return api;
}

// Desktop side of the phone link: creates a relay room, shows the QR code,
// connects WebRTC, measures latency and decodes motion samples.
import { config } from './config.js';
import { Signaling } from './signaling.js';
import { PeerLink } from './rtc.js';
import { decodeMotion } from './motion.js';

export function connectPhone({ qrEl, urlEl, onStatus = () => {}, onMotion = () => {}, onControl = () => {} }) {
  const params = new URLSearchParams(location.search);
  const sig = new Signaling(config.relayUrl, 'host');
  const link = new PeerLink(sig, 'host');
  const stats = { connected: false, samples: 0, dropped: 0, lastSeq: -1, rtt: null, route: null, hello: null, room: null };

  sig.addEventListener('room', (e) => {
    stats.room = e.detail.code;
    const q = new URLSearchParams({ room: e.detail.code });
    if (params.get('relay')) q.set('relay', params.get('relay'));
    const url = new URL(`controller.html?${q}`, location.href).href;
    const qr = qrcode(0, 'M'); // global from vendor/qrcode.js
    qr.addData(url);
    qr.make();
    if (qrEl) qrEl.innerHTML = qr.createSvgTag({ cellSize: 6, margin: 0, scalable: true });
    if (urlEl) urlEl.innerHTML = `<a href="${url}" target="_blank" rel="noopener">${url}</a>`;
    stats.controllerUrl = url;
    if (!stats.connected) onStatus('Scan the QR code with your phone', '');
  });
  const relayErrors = {
    rooms: 'The relay already has 10 open game screens from your network (this game and the hockey game share it). Close other game tabs; screens that went quiet are freed automatically. Retrying…',
    rate: 'Too many new rooms in the last minute. Retrying shortly…',
  };
  let lastError = null;
  sig.addEventListener('error', (e) => {
    lastError = relayErrors[e.detail.reason] || `Relay error: ${e.detail.reason}. Retrying…`;
    stats.relayError = e.detail.reason;
    onStatus(lastError, 'bad');
  });
  sig.addEventListener('room', () => { lastError = null; stats.relayError = null; });
  sig.addEventListener('close', () => {
    if (stats.connected) return;
    if (qrEl) qrEl.innerHTML = '';
    onStatus(lastError || 'Reaching the relay…', lastError ? 'bad' : '');
  });

  link.addEventListener('open', async () => {
    stats.connected = true;
    stats.lastSeq = -1;
    onStatus('Phone connected', 'on');
    stats.route = await link.routeType();
    onStatus(stats.hello?.streaming ? 'Phone connected' : 'Phone connected, tap Start on the phone', 'on');
  });
  link.addEventListener('state', (e) => {
    if (['disconnected', 'closed'].includes(e.detail)) { stats.connected = false; onStatus(`Phone ${e.detail}`, 'bad'); }
    if (e.detail === 'failed') stats.connected = false;
  });
  link.addEventListener('ice-report', (e) => {
    const r = e.detail;
    stats.iceReport = r;
    console.warn('ICE failed', r);
    if (!r) return;
    const giveUp = link.failures >= 3;
    onStatus(`Phone failed to link${giveUp ? '' : ', retrying…'} (this screen: ${r.local} · phone: ${r.remote} · pairs: ${r.pairs})`
      + (giveUp ? '. Try the phone on the same Wi-Fi as this computer, then reload.' : ''), 'bad');
  });
  link.addEventListener('peer-left', () => { stats.connected = false; onStatus('Phone left. Scan again or reopen the page on the phone.', 'bad'); });

  link.addEventListener('control', (e) => {
    const msg = JSON.parse(e.detail);
    if (msg.type === 'pong') {
      const rtt = performance.now() - msg.t;
      stats.rtt = stats.rtt == null ? rtt : stats.rtt * 0.8 + rtt * 0.2;
      link.send('control', JSON.stringify({ type: 'latency', ms: stats.rtt / 2 }));
      return;
    }
    if (msg.type === 'hello') {
      stats.hello = msg;
      onStatus(msg.streaming ? 'Phone connected' : 'Phone connected, tap Start on the phone', 'on');
    }
    onControl(msg);
  });
  setInterval(() => link.send('control', JSON.stringify({ type: 'ping', t: performance.now() })), 500);

  link.addEventListener('motion', (e) => {
    const s = decodeMotion(e.detail);
    // Unordered channel: ignore samples older than one we already used.
    if (s.seq <= stats.lastSeq) return;
    if (stats.lastSeq >= 0) stats.dropped += s.seq - stats.lastSeq - 1;
    stats.lastSeq = s.seq;
    stats.samples++;
    onMotion(s, performance.now());
  });

  // Close the relay socket when the page goes away, so the relay frees the room
  // right away instead of counting it against this network's room limit.
  addEventListener('pagehide', () => { sig.close(); link.pc?.close(); });

  const send = (msg) => link.send('control', JSON.stringify(msg));
  return { stats, send, link };
}

export function routeLabel(r) {
  if (!r) return '–';
  if (r.local === 'relay' || r.remote === 'relay') return 'TURN relay';
  if ([r.local, r.remote].some((c) => c === 'srflx' || c === 'prflx')) return 'direct via STUN';
  return 'direct, local network';
}

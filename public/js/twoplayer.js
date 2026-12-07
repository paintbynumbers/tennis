// Two-player lobby: go online with a name, see who else is waiting, challenge
// someone or accept a challenge. The lobby is ilmakkojahti's 1v1 lobby Worker
// (config.lobbyUrl); tennis players only see each other because hello carries
// tennis's own "game" number. The lobby passes the two descriptions for the
// WebRTC link (matchlink.js) and the TURN login; the match itself runs between
// the two computers. The challenger hosts and serves first.
//
// Lobby protocol (JSON text frames, see ilmakkojahti relay/worker.js):
//   -> hello {v:1, game, name, platform, nat}   <- welcome {id, name}, players [{id, name, status}]
//   -> challenge {to} / cancel / decline / accept
//   <- challenged {from, name} / cancelled / declined / peer_gone
//   <- match {peer, name, host, turn?}           both sides; then signal {data} both ways
//   -> status {s: in_match|available}            -> ping <- pong
import { config } from './config.js';
import { MatchLink } from './matchlink.js';

export const LOBBY_GAME = 7001;       // tennis in the shared lobby (ilmakkojahti uses its own protocol numbers, < 100)
const LINK_TIMEOUT_MS = 45000;   // a direct try, then a TURN try
const cleanName = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9 -]/g, '').slice(0, 12).trim();
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const REASONS = {
  busy: 'That player is busy.', gone: 'That player has left.', rate: 'Too many challenges, wait a minute.',
  full: 'The lobby is full (or this network has 4 lobby tabs open).', version: 'The lobby is newer than this page: reload.',
};

// onStart({name, host}), onMessage(msg), onEnd(reason): the game side.
export function setupTwoPlayer({ panel, button, store, onStart, onMessage, onEnd }) {
  let ws = null, pinger = 0, me = null, players = [], pending = null, opp = null, link = null, linkTimer = 0;
  let state = 'offline';          // offline | connecting | lobby | linking | playing
  let note = '';
  const stats = { rtt: null, path: '' };
  let name = store.get('tennis.name', '');

  panel.hidden = store.get('tennis.lobby', '') !== 'open';
  const toggle = (open = panel.hidden) => { panel.hidden = !open; store.set('tennis.lobby', open ? 'open' : ''); };
  button.onclick = () => toggle();

  const lsend = (obj) => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj)); };

  function render() {
    let body = '';
    if (state === 'offline' || state === 'connecting') {
      body = `<div class="tp-row"><input id="tp-name" maxlength="12" placeholder="Your name" value="${esc(name)}" aria-label="Your name">
        <button class="primary" data-a="online" ${state === 'connecting' ? 'disabled' : ''}>${state === 'connecting' ? 'Connecting…' : 'Go online'}</button></div>
        <p class="tp-hint">Each player opens this page on their own computer, connects their phone, and goes online here.</p>`;
    } else if (state === 'lobby') {
      const list = players.length ? players.map((p) => `<li><span>${esc(p.name)}</span>${
        p.status !== 'available' ? `<em>${p.status === 'in_match' ? 'playing' : 'busy'}</em>`
          : pending ? '' : `<button data-a="challenge" data-id="${esc(p.id)}">Challenge</button>`}</li>`).join('')
        : '<li class="tp-empty">Nobody else is online yet. Leave this open; they will show up here.</li>';
      let ask = '';
      if (pending?.kind === 'in') ask = `<div class="tp-ask"><b>${esc(pending.name)}</b> challenges you <button class="primary" data-a="accept">Play</button><button data-a="decline">No thanks</button></div>`;
      if (pending?.kind === 'out') ask = `<div class="tp-ask">Waiting for <b>${esc(pending.name)}</b>… <button data-a="cancel">Cancel</button></div>`;
      body = `<div class="tp-me">Online as <b>${esc(me?.name || name)}</b> <button data-a="offline">Go offline</button></div>${ask}<ul class="tp-list">${list}</ul>`;
    } else if (state === 'linking') {
      body = `<div class="tp-ask">Connecting to <b>${esc(opp.name)}</b>… <button data-a="leave">Cancel</button></div>`;
    } else if (state === 'playing') {
      body = `<div class="tp-ask">Playing <b>${esc(opp.name)}</b> <button data-a="leave">Leave match</button></div>
        <div class="tp-hint" id="tp-link">${stats.path || '…'}${stats.rtt != null ? ` · ${Math.round(stats.rtt)} ms` : ''}</div>`;
    }
    panel.innerHTML = `<div class="tp-head"><h1>Two players</h1><button data-a="close" aria-label="Close">✕</button></div>${body}
      ${note ? `<p class="tp-note">${esc(note)}</p>` : ''}`;
  }

  panel.addEventListener('click', (e) => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (!a) return;
    note = '';
    if (a === 'close') { toggle(false); return; }
    if (a === 'online') goOnline();
    if (a === 'offline') goOffline();
    if (a === 'challenge') {
      const p = players.find((x) => x.id === e.target.dataset.id);
      if (p) { pending = { kind: 'out', id: p.id, name: p.name }; lsend({ t: 'challenge', to: p.id }); }
    }
    if (a === 'cancel') { pending = null; lsend({ t: 'cancel' }); }
    if (a === 'accept') lsend({ t: 'accept' });
    if (a === 'decline') { pending = null; lsend({ t: 'decline' }); }
    if (a === 'leave') leave('You left the match.');
    render();
  });
  panel.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'tp-name') { goOnline(); render(); } });

  function goOnline() {
    const input = panel.querySelector('#tp-name');
    name = cleanName(input ? input.value : name);
    if (!name) { note = 'Type a name first (letters and numbers).'; return; }
    store.set('tennis.name', name);
    state = 'connecting';
    const sock = new WebSocket(config.lobbyUrl);
    ws = sock;
    sock.onopen = () => sock.send(JSON.stringify({ t: 'hello', v: 1, game: LOBBY_GAME, name, platform: 'web', nat: 'unknown' }));
    sock.onmessage = (e) => { let m; try { m = JSON.parse(e.data); } catch { return; } if (sock === ws) { handle(m); render(); } };
    sock.onclose = () => {
      if (sock !== ws) return;
      ws = null; clearInterval(pinger); me = null; players = []; pending = null;
      if (state === 'connecting' && !note) note = 'Could not reach the lobby.';
      if (state !== 'playing' && state !== 'linking') state = 'offline';
      render();
    };
    clearInterval(pinger);
    pinger = setInterval(() => lsend({ t: 'ping' }), 25000);
  }

  function goOffline() {
    const sock = ws; ws = null; clearInterval(pinger);
    try { sock?.close(); } catch { /* closed */ }
    me = null; players = []; pending = null; state = 'offline';
  }

  function handle(m) {
    switch (m.t) {
    case 'welcome': me = { id: m.id, name: m.name }; if (state === 'connecting') state = 'lobby'; break;
    case 'players': players = (m.players || []).filter((p) => p.id !== me?.id); break;
    case 'challenged': pending = { kind: 'in', id: m.from, name: m.name }; toggle(true); break;
    case 'cancelled': if (pending?.kind === 'in') note = `${pending.name} called it off.`; pending = null; break;
    case 'declined': if (pending) note = `${pending.name} said no thanks.`; pending = null; break;
    case 'peer_gone':
      if (state === 'linking') { failLink('The other player left.'); break; }
      if (pending) note = `${pending.name} has left.`;
      pending = null; break;
    case 'match': pending = null; startLink(m); break;
    case 'signal': link?.onSignal(m.data); break;
    case 'error':
      note = REASONS[m.reason] || `Lobby: ${m.reason}`;
      if (m.reason === 'busy' || m.reason === 'gone' || m.reason === 'rate') pending = null;
      break;
    default: break;
    }
  }

  function startLink(m) {
    opp = { id: m.peer, name: m.name, host: !!m.host };
    state = 'linking';
    stats.rtt = null; stats.path = '';
    const l = new MatchLink({ host: opp.host, turn: m.turn || null, sendSignal: (data) => lsend({ t: 'signal', data }) });
    link = l;
    clearTimeout(linkTimer);
    linkTimer = setTimeout(() => { if (link === l && state === 'linking') failLink('The two computers could not connect in time.'); }, LINK_TIMEOUT_MS);
    l.addEventListener('open', () => {
      if (link !== l) return;
      clearTimeout(linkTimer);
      state = 'playing';
      lsend({ t: 'status', s: 'in_match' });
      onStart({ name: opp.name, host: opp.host });
      render();
    });
    l.addEventListener('path', (e) => { stats.path = { LAN: 'Local network', STUN: 'Direct', TURN: 'Through TURN' }[e.detail]; render(); });
    l.addEventListener('failed', (e) => { if (link === l) failLink(`Could not connect: ${e.detail.reason}.`); });
    l.addEventListener('closed', (e) => {
      if (link !== l) return;
      link = null;
      const was = state;
      backToLobby();
      if (was === 'playing') { note = `${opp.name} left the match.`; onEnd(note); }
      else note = `Could not connect: ${e.detail.reason}.`;
      render();
    });
    l.addEventListener('message', (e) => {
      const msg = e.detail.msg;
      if (msg.type === 'ping') { l.send({ type: 'pong', t: msg.t }); return; }
      if (msg.type === 'pong') { const r = performance.now() - msg.t; stats.rtt = stats.rtt == null ? r : stats.rtt * 0.8 + r * 0.2; return; }
      if (msg.type === 'bye') { l.close(); return; }
      onMessage(msg);
    });
  }

  function backToLobby() {
    clearTimeout(linkTimer);
    state = ws ? (me ? 'lobby' : 'connecting') : 'offline';
    lsend({ t: 'status', s: 'available' });
  }
  function failLink(why) {
    const l = link; link = null;
    l?.end('failed', why);
    backToLobby();
    note = why;
    render();
  }
  function leave(why) {
    const l = link; link = null;
    const was = state;
    if (l) { l.send({ type: 'bye' }); setTimeout(() => l.close(), 200); }
    backToLobby();
    if (was === 'playing') onEnd(why);
  }

  setInterval(() => {
    if (state !== 'playing' || !link) return;
    link.send({ type: 'ping', t: performance.now() });
    const el = panel.querySelector('#tp-link');
    if (el) el.textContent = `${stats.path || '…'}${stats.rtt != null ? ` · ${Math.round(stats.rtt)} ms` : ''}`;
  }, 1000);

  addEventListener('pagehide', () => { try { link?.send({ type: 'bye' }); ws?.close(); } catch { /* closing */ } });
  render();

  return {
    stats,
    get playing() { return state === 'playing'; },
    get state() { return state; },
    get players() { return players; },
    get link() { return link; },
    send: (msg) => link?.send(msg),
    sendFast: (msg) => link?.send(msg, true),
    open: () => toggle(true),
    leave: () => { leave('You left the match.'); render(); },
    // Test hooks: go online with a name, challenge by name.
    goOnline: (n) => { name = n; panel.querySelector('#tp-name') && (panel.querySelector('#tp-name').value = n); goOnline(); render(); },
    challenge: (n) => { const p = players.find((x) => x.name === n); if (p) { pending = { kind: 'out', id: p.id, name: p.name }; lsend({ t: 'challenge', to: p.id }); render(); } return !!p; },
    accept: () => { lsend({ t: 'accept' }); },
  };
}

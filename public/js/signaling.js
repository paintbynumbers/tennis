// Signaling client for the room relay used by the hockey game
// (paintbynumbers/ilmakiekko tools/relay/worker.js). Only SDP and ICE
// candidates pass through it; motion and game data go peer to peer.
//
// Relay protocol (JSON text frames, one WebSocket per client):
//   host:   GET /ws            -> send {"t":"create","name","password","unlisted"}
//                                 <- {"t":"created","code":"ABCDEF"}
//   phone:  GET /ws?code=ABCDEF -> send {"t":"join","password"}
//                                 <- {"t":"joined","name"} or {"t":"error","reason"}
//   both:   {"t":"signal","data":"<string, max 1024 chars>"} forwarded to the other side
//   relay -> host {"t":"peer","on":1} when the phone joins; {"t":"left"} when the other side closes.
//   host:   {"t":"ping"} every PING_MS -> {"t":"pong"}. The relay frees a room whose host stopped pinging
//           (laptop asleep, network gone without a close) once that network reaches its open-room limit.
//
// Signal payloads can exceed the relay's 1024 character limit (SDP), so each
// payload is split into chunks "id|index|count|piece" and reassembled here.
//
// Events: 'room' {code} (host), 'peer-joined', 'peer-left', 'signal' {data},
//         'error' {reason}, 'open', 'close'.
const CHUNK = 900;
const PING_MS = 20000;

export class Signaling extends EventTarget {
  constructor(baseUrl, role, code = null) {
    super();
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.role = role;
    this.code = code;
    this.closed = false;
    this.ready = false;
    this.queue = [];
    this.partial = new Map();
    this.nextId = 1;
    this.retryMs = 1500;
    this.connect();
  }

  connect() {
    const url = this.role === 'host' ? `${this.baseUrl}/ws` : `${this.baseUrl}/ws?code=${encodeURIComponent(this.code)}`;
    this.ready = false;
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      if (this.role === 'host') ws.send(JSON.stringify({ t: 'create', name: 'tennis', password: '', unlisted: 1 }));
      else ws.send(JSON.stringify({ t: 'join', password: '' }));
      this.emit('open');
    };
    ws.onmessage = (e) => {
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'pong') return;
      if (m.t === 'created') { this.code = m.code; this.markReady(); this.emit('room', { code: m.code }); }
      else if (m.t === 'joined') { this.markReady(); }
      else if (m.t === 'peer') { this.emit('peer-joined'); }
      else if (m.t === 'left') { this.emit('peer-left'); }
      else if (m.t === 'signal') { this.onChunk(m.data); }
      else if (m.t === 'error') { this.lastError = m.reason; this.emit('error', { reason: m.reason }); }
    };
    ws.onclose = () => {
      clearInterval(this.pinger);
      if (ws !== this.ws) return;
      this.ready = false;
      this.emit('close');
      if (this.closed) return;
      // "gone": the game screen's room no longer exists; it shows a new QR code.
      if (this.lastError === 'gone') return;
      setTimeout(() => this.connect(), this.retryMs);
      this.retryMs = Math.min(this.retryMs * 2, 15000);
    };
  }

  markReady() {
    this.ready = true;
    clearInterval(this.pinger);
    if (this.role === 'host') {
      const ws = this.ws;
      const ping = () => { if (ws.readyState === WebSocket.OPEN) ws.send('{"t":"ping"}'); };
      ping();
      this.pinger = setInterval(ping, PING_MS);
    }
    this.retryMs = 1500;
    this.lastError = null;
    for (const m of this.queue.splice(0)) this.ws.send(m);
  }

  send(data) {
    const text = JSON.stringify(data);
    const id = (this.nextId++).toString(36);
    const count = Math.ceil(text.length / CHUNK) || 1;
    for (let i = 0; i < count; i++) {
      const frame = JSON.stringify({ t: 'signal', data: `${id}|${i}|${count}|${text.slice(i * CHUNK, (i + 1) * CHUNK)}` });
      if (this.ready) this.ws.send(frame);
      else this.queue.push(frame);
    }
  }

  onChunk(raw) {
    const m = /^([0-9a-z]+)\|(\d+)\|(\d+)\|([\s\S]*)$/.exec(raw);
    if (!m) return;
    const [, id, i, count, piece] = m;
    let p = this.partial.get(id);
    if (!p) { p = { parts: [], got: 0 }; this.partial.set(id, p); }
    if (p.parts[+i] === undefined) { p.parts[+i] = piece; p.got++; }
    if (p.got < +count) return;
    this.partial.delete(id);
    let data;
    try { data = JSON.parse(p.parts.join('')); } catch { return; }
    this.emit('signal', { data });
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  close() { this.closed = true; clearInterval(this.pinger); this.ws.close(); }
}

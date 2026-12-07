// WebRTC link between the desktop (host) and the phone (controller).
// The host creates the offer and two data channels:
//   "motion"  unordered, no retransmits: latest sensor sample wins, a lost
//             packet is better skipped than delivered late.
//   "control" reliable and ordered: pings, calibration, game events.
// STUN first: the first try has no TURN server, so the link is direct whenever
// it can be. Only when that try fails (or hasn't connected in DIRECT_MS) does
// the host try again with the owner's TURN server (config.js) as well; the
// offer says so, and the phone then adds it too. ICE still prefers a direct
// route on that try.
import { config, turnReady } from './config.js';

const DIRECT_MS = 8000;
const stunOnly = () => config.iceServers.filter((s) => s !== config.turn);

export class PeerLink extends EventTarget {
  constructor(signaling, role) {
    super();
    this.sig = signaling;
    this.role = role;
    this.pc = null;
    this.channels = {};
    this.pendingIce = [];

    signaling.addEventListener('peer-joined', () => {
      if (role === 'host') this.start();
    });
    signaling.addEventListener('peer-left', () => this.emit('peer-left'));
    signaling.addEventListener('signal', (e) => this.onSignal(e.detail.data));
  }

  newPc(useTurn = false) {
    if (this.pc) this.pc.close();
    clearTimeout(this.directTimer);
    this.channels = {};
    this.pendingIce = [];
    this.usingTurn = useTurn && !!config.turn;
    let pc;
    try { pc = new RTCPeerConnection({ iceServers: this.usingTurn ? [...stunOnly(), config.turn] : stunOnly() }); } catch {
      this.usingTurn = false;          // a TURN address the browser refuses: go on without it
      pc = new RTCPeerConnection({ iceServers: stunOnly() });
    }
    this.pc = pc;
    pc.onicecandidate = (e) => { if (e.candidate) this.sig.send({ ice: e.candidate }); };
    pc.onconnectionstatechange = () => {
      if (pc !== this.pc) return;
      this.emit('state', pc.connectionState);
      if (pc.connectionState === 'connected') { this.failures = 0; clearTimeout(this.directTimer); }
      if (pc.connectionState === 'failed') {
        this.failures = (this.failures || 0) + 1;
        this.iceReport().then((r) => { this.lastReport = r; this.emit('ice-report', r); });
        // Retry with a fresh ICE gathering (now with TURN as a fallback) a couple
        // of times, then stop: a network that blocks every route will not change by retrying.
        if (this.role === 'host' && this.failures < 3) setTimeout(() => this.start(true), 500);
      }
    };
    pc.ondatachannel = (e) => this.setupChannel(e.channel);
    return pc;
  }

  // withTurn: the fallback try, with the TURN server as well as STUN.
  async start(withTurn = false) {
    if (withTurn) await turnReady;     // long since fetched by now (config.js)
    const pc = this.newPc(withTurn);
    this.setupChannel(pc.createDataChannel('motion', { ordered: false, maxRetransmits: 0 }));
    this.setupChannel(pc.createDataChannel('control', { ordered: true }));
    await pc.setLocalDescription(await pc.createOffer());
    this.sig.send({ sdp: pc.localDescription, turn: this.usingTurn });
    // A direct try that hasn't connected in a while: try again with TURN.
    if (!this.usingTurn) {
      this.directTimer = setTimeout(async () => {
        if (pc !== this.pc || pc.connectionState === 'connected' || !(await turnReady) || pc !== this.pc) return;
        console.log('phone link: no direct route yet, trying again with TURN');
        this.start(true);
      }, DIRECT_MS);
    }
  }

  async onSignal(data) {
    if (data.sdp) {
      if (data.sdp.type === 'offer') {
        if (data.turn) await turnReady;
        const pc = this.newPc(!!data.turn);
        await pc.setRemoteDescription(data.sdp);
        await pc.setLocalDescription(await pc.createAnswer());
        this.sig.send({ sdp: pc.localDescription });
      } else if (this.pc) {
        await this.pc.setRemoteDescription(data.sdp);
      }
      for (const c of this.pendingIce.splice(0)) await this.pc.addIceCandidate(c).catch(() => {});
    } else if (data.ice) {
      if (globalThis.__blockDirect && !this.usingTurn) return;   // test hook: a direct try that can't connect
      if (this.pc && this.pc.remoteDescription) await this.pc.addIceCandidate(data.ice).catch(() => {});
      else this.pendingIce.push(data.ice);
    }
  }

  setupChannel(ch) {
    ch.binaryType = 'arraybuffer';
    this.channels[ch.label] = ch;
    ch.onopen = () => {
      if (this.channels.motion?.readyState === 'open' && this.channels.control?.readyState === 'open') {
        this.emit('open');
      }
    };
    ch.onclose = () => this.emit('channel-close', ch.label);
    ch.onmessage = (e) => this.emit(ch.label, e.data);
  }

  send(label, data) {
    const ch = this.channels[label];
    if (!ch || ch.readyState !== 'open') return false;
    // Never let motion back up: if the buffer is filling, drop this sample.
    if (label === 'motion' && ch.bufferedAmount > 4096) return false;
    ch.send(data);
    return true;
  }

  // Which network path ICE picked: "host" (same network), "srflx" (via STUN)
  // or "relay" (via TURN).
  async routeType() {
    if (!this.pc) return null;
    const stats = await this.pc.getStats();
    let pair = null;
    stats.forEach((s) => {
      if (s.type === 'transport' && s.selectedCandidatePairId) pair = stats.get(s.selectedCandidatePairId);
    });
    if (!pair) stats.forEach((s) => { if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') pair = s; });
    if (!pair) return null;
    const local = stats.get(pair.localCandidateId);
    const remote = stats.get(pair.remoteCandidateId);
    return { local: local?.candidateType, remote: remote?.candidateType };
  }

  // Why ICE failed: which kinds of addresses each side offered and how far the
  // candidate pairs got. "host" = local address, "srflx" = public address seen
  // by STUN, "relay" = TURN. Families v4/v6; mDNS = hidden .local address.
  async iceReport() {
    if (!this.pc) return null;
    const stats = await this.pc.getStats();
    const kind = (c) => {
      const a = c.address || c.ip || '';
      const fam = a.endsWith('.local') ? 'mDNS' : a.includes(':') ? 'v6' : a ? 'v4' : '?';
      return `${c.candidateType}/${fam}${c.protocol === 'tcp' ? '/tcp' : ''}`;
    };
    const count = (list) => Object.entries(list.reduce((m, k) => ((m[k] = (m[k] || 0) + 1), m), {}))
      .map(([k, n]) => (n > 1 ? `${k}×${n}` : k)).join(', ') || 'none';
    const local = [], remote = [], pairs = {};
    stats.forEach((s) => {
      if (s.type === 'local-candidate') local.push(kind(s));
      else if (s.type === 'remote-candidate') remote.push(kind(s));
      else if (s.type === 'candidate-pair') pairs[s.state] = (pairs[s.state] || 0) + 1;
    });
    return {
      local: count(local), remote: count(remote),
      pairs: Object.entries(pairs).map(([k, n]) => `${k} ${n}`).join(', ') || 'none',
      turn: !!this.usingTurn,
    };
  }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
}

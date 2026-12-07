// Desktop-to-desktop link for a two-player match, set up through the lobby
// (twoplayer.js). Ported from ilmakkojahti's web/rtc.js (itself from the hockey
// game), with the lessons learned there:
// - No trickle: the whole description, candidates included, goes through the
//   lobby once gathering is complete, or once the public (STUN) address and,
//   on the TURN try, the TURN address are known (or after GATHER_MS with what
//   it has).
// - STUN first: the first try has no TURN server, so the link is direct when it
//   can be. If it fails, or hasn't opened in DIRECT_MS, the host starts a second
//   try that adds the TURN server (ICE still prefers a direct route there).
// - The remote description goes in without its candidate lines; they are added
//   once our own gathering is done (Chrome can otherwise end gathering early
//   when the peer's host candidate is an address of this machine).
// - When every check goes unanswered, the same candidates under a fresh
//   foundation start the checks again (a few rounds).
// - The TURN server is the owner's own; the lobby hands out its login.
// Two negotiated channels: "game" reliable and ordered (shots, results), "fast"
// unordered without retransmits (player positions).
// Events: 'open', 'message' (parsed JSON; detail.fast for the fast channel),
// 'failed' {reason}, 'closed' {reason}.
import { config } from './config.js';

const GATHER_MS = 8000;
const MAX_ROUNDS = 3;
const DIRECT_MS = 10000;   // how long the direct try gets before the TURN try

function splitSdp(sdp) {
  const keep = [], cands = [];
  for (const line of sdp.split('\r\n')) {
    if (line.startsWith('a=candidate:')) cands.push(line.slice(2));
    else if (line !== 'a=end-of-candidates') keep.push(line);
  }
  return { sdp: keep.join('\r\n'), cands };
}

export class MatchLink extends EventTarget {
  // host: makes the offer. turn: {urls, username, credential} or null.
  // sendSignal(string): passes a description to the other player through the lobby.
  constructor({ host, turn, sendSignal }) {
    super();
    this.host = host;
    this.sendSignal = sendSignal;
    this.isOpen = false; this.ended = false; this.path = '';
    // The lobby's TURN login, or else the one the page fetched (config.js).
    this.turn = turn || config.turn || null;
    this.try = 0;
    if (host) this.attempt(1);
  }

  // Try 1 is STUN only (a direct link whenever one exists); try 2, the
  // fallback, adds the TURN server. The host starts each try; its offer says
  // which, and the other side follows.
  attempt(n) {
    if (this.pc) { this.pc.onconnectionstatechange = null; try { this.pc.close(); } catch { /* closed */ } }
    clearInterval(this.gatherTimer); clearTimeout(this.directTimer);
    this.try = n;
    this.gathered = false; this.remoteCands = []; this.remoteAll = []; this.rounds = 0;
    this.sawSrflx = false; this.sawRelay = false;
    const stun = config.iceServers.filter((s) => s !== config.turn);
    this.turnOn = n >= 2 && !!this.turn;
    let pc;
    try { pc = new RTCPeerConnection({ iceServers: this.turnOn ? [...stun, this.turn] : stun }); } catch (e) {
      // A TURN address the browser refuses: go on without it rather than fail the match.
      console.warn('match: turn server refused', e);
      this.turnOn = false;
      pc = new RTCPeerConnection({ iceServers: stun });
    }
    this.pc = pc;
    this.dc = pc.createDataChannel('game', { negotiated: true, id: 0 });
    this.fast = pc.createDataChannel('fast', { negotiated: true, id: 1, ordered: false, maxRetransmits: 0 });
    const onmsg = (fast) => (e) => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      this.emit('message', { msg: m, fast });
    };
    this.dc.onmessage = onmsg(false);
    this.fast.onmessage = onmsg(true);
    this.dc.onopen = () => { if (pc !== this.pc) return; clearTimeout(this.directTimer); this.isOpen = true; this.refreshPath(); this.emit('open'); };
    this.dc.onclose = () => { if (pc === this.pc && this.isOpen) this.end('closed', 'the link closed'); };
    pc.onicecandidate = (e) => {
      if (!e.candidate || pc !== this.pc) return;
      if (e.candidate.type === 'srflx') this.sawSrflx = true;
      if (e.candidate.type === 'relay') this.sawRelay = true;
      if (this.sawSrflx && (!this.turnOn || this.sawRelay)) this.done();
    };
    pc.onicegatheringstatechange = () => { if (pc === this.pc && pc.iceGatheringState === 'complete') this.done(); };
    pc.onconnectionstatechange = () => {
      if (pc !== this.pc) return;
      const st = pc.connectionState;
      if (st === 'failed') {
        if (this.isOpen) this.end('closed', 'the link was lost');
        else if (!this.knockAgain()) this.fallback();
      } else if (st === 'closed' || (st === 'disconnected' && this.isOpen)) {
        // "disconnected" can recover; give it a few seconds.
        clearTimeout(this.dropTimer);
        this.dropTimer = setTimeout(() => { if (pc === this.pc && ['disconnected', 'closed', 'failed'].includes(pc.connectionState)) this.end('closed', 'the link was lost'); }, 5000);
      }
    };
    this.t0 = performance.now();
    this.gatherTimer = setInterval(() => {
      if (!this.gathered && performance.now() - this.t0 > GATHER_MS && pc.localDescription?.sdp.includes('a=candidate:')) this.done();
    }, 250);
    // The host gives a direct try DIRECT_MS after sending its offer before falling back to TURN.
    if (this.host) pc.createOffer().then((o) => pc.setLocalDescription(o)).catch((e) => this.end('failed', String(e)));
  }

  // The direct try failed: try again with TURN (host), or wait for the host's new offer.
  fallback() {
    if (this.ended || this.isOpen) return;
    if (this.try < 2 && this.turn) {
      if (this.host) { console.log('match: no direct route, trying again with TURN'); this.attempt(2); }
      return;   // the other side waits for the host's TURN offer (the lobby timeout covers a host that never sends one)
    }
    this.end('failed', this.turnOn ? 'no route between the computers, not even through TURN' : 'no direct route between the computers');
  }

  // A description from the other player.
  onSignal(text) {
    let d; try { d = JSON.parse(text); } catch { return; }
    if (!d || !d.sdp || this.ended) return;
    if (d.type === 'offer' && !this.host && (d.try || 1) !== this.try) this.attempt(d.try || 1);
    if ((d.try || 1) !== this.try) return;            // an answer to an earlier try
    const parts = splitSdp(d.sdp);
    this.remoteCands = parts.cands;
    const pc = this.pc;
    if (d.type === 'offer' && !this.host) {
      pc.setRemoteDescription({ type: 'offer', sdp: parts.sdp })
        .then(() => pc.createAnswer()).then((a) => pc.setLocalDescription(a))
        .catch((e) => this.end('failed', String(e)));
    } else if (d.type === 'answer' && this.host) {
      pc.setRemoteDescription({ type: 'answer', sdp: parts.sdp })
        .then(() => { if (this.gathered) this.addRemoteCands(); })
        .catch((e) => this.end('failed', String(e)));
    }
  }

  // Our gathering is over (complete, or good enough): send our description.
  done() {
    if (this.gathered) return;
    this.gathered = true;
    clearInterval(this.gatherTimer);
    const d = this.pc.localDescription;
    this.sendSignal(JSON.stringify({ type: d.type, sdp: d.sdp, try: this.try }));
    this.addRemoteCands();
    // A direct try that hasn't opened in a while: fall back to TURN.
    if (this.host && this.try === 1 && this.turn) {
      const pc = this.pc;
      clearTimeout(this.directTimer);
      this.directTimer = setTimeout(() => { if (pc === this.pc && !this.isOpen) this.fallback(); }, DIRECT_MS);
    }
  }

  addRemoteCands() {
    const cands = this.remoteCands;
    if (!cands.length) return;
    if (globalThis.__blockDirect && !this.turnOn) return;   // test hook: a direct try that can't connect
    this.remoteCands = [];
    this.remoteAll = cands;
    for (const c of cands) this.pc.addIceCandidate({ candidate: c, sdpMid: '0' }).catch(() => {});
    this.pc.addIceCandidate({ candidate: '', sdpMid: '0' }).catch(() => {});
  }

  knockAgain() {
    if (!this.remoteAll.length || this.rounds >= MAX_ROUNDS) return false;
    const round = ++this.rounds;
    for (const c of this.remoteAll) {
      const again = c.replace(/^candidate:(\S+)/, (m, f) => `candidate:${f}0${round}`);
      this.pc.addIceCandidate({ candidate: again, sdpMid: '0' }).catch(() => {});
    }
    console.log(`match: checks restarted, round ${round}`);
    return true;
  }

  // Which way the open link goes: LAN, STUN (public addresses) or TURN.
  async refreshPath() {
    try {
      const st = await this.pc.getStats();
      let pair = null;
      st.forEach((r) => { if (r.type === 'transport' && r.selectedCandidatePairId) pair = st.get(r.selectedCandidatePairId); });
      if (!pair) st.forEach((r) => { if (!pair && r.type === 'candidate-pair' && r.state === 'succeeded' && r.nominated) pair = r; });
      if (!pair) { setTimeout(() => this.refreshPath(), 1000); return; }
      const l = st.get(pair.localCandidateId), r = st.get(pair.remoteCandidateId);
      const lt = l?.candidateType, rt = r?.candidateType, ra = String(r?.address || r?.ip || '');
      const lan = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|f[cd]|fe80:)|\.local$/i.test(ra);
      this.path = lt === 'relay' || rt === 'relay' ? 'TURN' : lt === 'host' && (rt === 'host' || lan) ? 'LAN' : 'STUN';
      this.emit('path', this.path);
    } catch { /* closed */ }
  }

  send(msg, fast = false) {
    const ch = fast && this.fast?.readyState === 'open' ? this.fast : this.dc;
    if (ch?.readyState !== 'open') return false;
    if (fast && ch.bufferedAmount > 8192) return false;
    try { ch.send(JSON.stringify(msg)); return true; } catch { return false; }
  }

  end(type, reason) {
    if (this.ended) return;
    this.ended = true;
    clearInterval(this.gatherTimer);
    clearTimeout(this.dropTimer);
    clearTimeout(this.directTimer);
    try { this.dc?.close(); this.fast?.close(); this.pc?.close(); } catch { /* already closed */ }
    this.emit(type, { reason });
  }

  close() { this.end('closed', 'left'); }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
}

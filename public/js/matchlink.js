// Desktop-to-desktop link for a two-player match, set up through the lobby
// (twoplayer.js). Ported from ilmakkojahti's web/rtc.js (itself from the hockey
// game), with the lessons learned there:
// - No trickle: the whole description, candidates included, goes through the
//   lobby once gathering is complete, or once the public (STUN) address and,
//   when there is a TURN server, the TURN address are known (or after GATHER_MS
//   with what it has).
// - The remote description goes in without its candidate lines; they are added
//   once our own gathering is done (Chrome can otherwise end gathering early
//   when the peer's host candidate is an address of this machine).
// - When every check goes unanswered, the same candidates under a fresh
//   foundation start the checks again (a few rounds).
// - STUN plus the TURN server the lobby hands out (the owner's own); ICE still
//   prefers a direct route.
// Two negotiated channels: "game" reliable and ordered (shots, results), "fast"
// unordered without retransmits (player positions).
// Events: 'open', 'message' (parsed JSON; detail.fast for the fast channel),
// 'failed' {reason}, 'closed' {reason}.
import { config } from './config.js';

const GATHER_MS = 8000;
const MAX_ROUNDS = 3;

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
    this.gathered = false; this.isOpen = false; this.ended = false;
    this.remoteCands = []; this.remoteAll = []; this.rounds = 0;
    this.sawSrflx = false; this.sawRelay = false; this.path = '';
    // The lobby's TURN login, or else the one the page fetched (config.js).
    const stun = config.iceServers.filter((s) => s !== config.turn);
    turn = turn || config.turn || null;
    const servers = turn ? [...stun, turn] : stun;
    this.turnOn = !!turn;
    let pc;
    try { pc = new RTCPeerConnection({ iceServers: servers }); } catch (e) {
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
    this.dc.onopen = () => { this.isOpen = true; this.refreshPath(); this.emit('open'); };
    this.dc.onclose = () => this.end('closed', 'the link closed');
    pc.onicecandidate = (e) => {
      if (!e.candidate) return;
      if (e.candidate.type === 'srflx') this.sawSrflx = true;
      if (e.candidate.type === 'relay') this.sawRelay = true;
      if (this.sawSrflx && (!this.turnOn || this.sawRelay)) this.done();
    };
    pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === 'complete') this.done(); };
    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      if (st === 'failed') {
        if (this.isOpen) this.end('closed', 'the link was lost');
        else if (!this.knockAgain()) this.end('failed', this.turnOn ? 'no route between the computers, not even through TURN' : 'no direct route between the computers');
      } else if (st === 'closed' || (st === 'disconnected' && this.isOpen)) {
        // "disconnected" can recover; give it a few seconds.
        clearTimeout(this.dropTimer);
        this.dropTimer = setTimeout(() => { if (['disconnected', 'closed', 'failed'].includes(pc.connectionState)) this.end('closed', 'the link was lost'); }, 5000);
      }
    };
    this.gatherTimer = setInterval(() => {
      if (!this.gathered && performance.now() - this.t0 > GATHER_MS && pc.localDescription?.sdp.includes('a=candidate:')) this.done();
    }, 250);
    this.t0 = performance.now();
    if (host) pc.createOffer().then((o) => pc.setLocalDescription(o)).catch((e) => this.end('failed', String(e)));
  }

  // A description from the other player.
  onSignal(text) {
    let d; try { d = JSON.parse(text); } catch { return; }
    if (!d || !d.sdp || this.ended) return;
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
    this.sendSignal(JSON.stringify({ type: d.type, sdp: d.sdp }));
    this.addRemoteCands();
  }

  addRemoteCands() {
    const cands = this.remoteCands;
    if (!cands.length) return;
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
    const ch = fast && this.fast.readyState === 'open' ? this.fast : this.dc;
    if (ch.readyState !== 'open') return false;
    if (fast && ch.bufferedAmount > 8192) return false;
    try { ch.send(JSON.stringify(msg)); return true; } catch { return false; }
  }

  end(type, reason) {
    if (this.ended) return;
    this.ended = true;
    clearInterval(this.gatherTimer);
    clearTimeout(this.dropTimer);
    try { this.dc.close(); this.fast.close(); this.pc.close(); } catch { /* already closed */ }
    this.emit(type, { reason });
  }

  close() { this.end('closed', 'left'); }

  emit(type, detail) { this.dispatchEvent(new CustomEvent(type, { detail })); }
}

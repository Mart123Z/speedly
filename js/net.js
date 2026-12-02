// Speedly — réseau temps réel entre l'écran et les téléphones (WebRTC via PeerJS).
// Pas de serveur à héberger : PeerJS utilise son serveur public gratuit pour la mise en relation,
// puis les données circulent en direct (pair-à-pair) entre la manette et l'écran.

const PREFIX = 'speedly-v1-';
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PEER_OPTS = {
  debug: 0,
  config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }] },
};

export function randomCode(n = 4) {
  let s = '';
  for (let i = 0; i < n; i++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return s;
}

export class Host {
  constructor({ onOpen, onConnect, onData, onClose, onError }) {
    this.cb = { onOpen, onConnect, onData, onClose, onError };
    this.conns = new Map();
    this.code = null;
    this.tries = 0;
  }
  start(code) {
    this.code = code || localStorage.getItem('speedly.hostCode') || randomCode();
    const peer = new window.Peer(PREFIX + this.code, PEER_OPTS);
    this.peer = peer;
    peer.on('open', () => {
      this.tries = 0;
      try { localStorage.setItem('speedly.hostCode', this.code); } catch {}
      this.cb.onOpen && this.cb.onOpen(this.code);
    });
    peer.on('connection', conn => {
      conn.on('open', () => {
        this.conns.set(conn.peer, conn);
        this.cb.onConnect && this.cb.onConnect(conn.peer);
      });
      conn.on('data', d => this.cb.onData && this.cb.onData(conn.peer, d));
      const closed = () => {
        if (this.conns.get(conn.peer) === conn) {
          this.conns.delete(conn.peer);
          this.cb.onClose && this.cb.onClose(conn.peer);
        }
      };
      conn.on('close', closed);
      conn.on('error', closed);
    });
    peer.on('disconnected', () => { setTimeout(() => { if (!peer.destroyed) peer.reconnect(); }, 1000); });
    peer.on('error', err => {
      if (err.type === 'unavailable-id') {
        // Code déjà pris : on en génère un autre
        try { localStorage.removeItem('speedly.hostCode'); } catch {}
        peer.destroy();
        if (this.tries++ < 5) this.start(randomCode());
        return;
      }
      if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') {
        this.cb.onError && this.cb.onError(err);
        return;
      }
      console.warn('[Speedly host]', err.type, err);
    });
  }
  send(id, msg) {
    const c = this.conns.get(id);
    if (c && c.open) { try { c.send(msg); } catch {} }
  }
  broadcast(msg) { for (const id of this.conns.keys()) this.send(id, msg); }
  kick(id) { const c = this.conns.get(id); if (c) c.close(); }
}

export class Client {
  constructor({ onOpen, onData, onStatus }) {
    this.cb = { onOpen, onData, onStatus };
    this.conn = null;
    this.code = null;
    this.wantOpen = false;
    this.retry = 0;
  }
  status(s, detail) { this.cb.onStatus && this.cb.onStatus(s, detail); }
  connect(code) {
    this.code = code.toUpperCase().trim();
    this.wantOpen = true;
    this.status('connecting');
    if (!this.peer || this.peer.destroyed) {
      this.peer = new window.Peer(PEER_OPTS);
      this.peer.on('open', () => this._dial());
      this.peer.on('disconnected', () => { if (this.wantOpen && !this.peer.destroyed) setTimeout(() => this.peer.reconnect(), 1000); });
      this.peer.on('error', err => {
        if (err.type === 'peer-unavailable') {
          this.status('notfound');
          this._scheduleRetry();
        } else if (err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error') {
          this.status('offline');
          this._scheduleRetry();
        } else console.warn('[Speedly]', err.type, err);
      });
    } else if (this.peer.open) this._dial();
  }
  _scheduleRetry() {
    if (!this.wantOpen) return;
    clearTimeout(this._rt);
    const delay = Math.min(5000, 1200 + this.retry++ * 600);
    this._rt = setTimeout(() => { if (this.wantOpen && !(this.conn && this.conn.open)) this._dial(); }, delay);
  }
  _dial() {
    if (!this.peer || !this.peer.open) return;
    if (this.conn) { try { this.conn.close(); } catch {} }
    const conn = this.peer.connect(PREFIX + this.code, { reliable: true, serialization: 'json' });
    this.conn = conn;
    const t = setTimeout(() => { if (!conn.open) { this.status('notfound'); this._scheduleRetry(); } }, 8000);
    conn.on('open', () => {
      clearTimeout(t);
      this.retry = 0;
      this.status('connected');
      this.cb.onOpen && this.cb.onOpen();
    });
    conn.on('data', d => this.cb.onData && this.cb.onData(d));
    conn.on('close', () => {
      if (this.conn !== conn) return;
      this.status('lost');
      this._scheduleRetry();
    });
    conn.on('error', () => {});
  }
  send(msg) { if (this.conn && this.conn.open) { try { this.conn.send(msg); } catch {} } }
  get open() { return !!(this.conn && this.conn.open); }
  disconnect() {
    this.wantOpen = false;
    clearTimeout(this._rt);
    if (this.conn) try { this.conn.close(); } catch {}
    this.conn = null;
  }
}

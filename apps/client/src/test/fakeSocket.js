// A stand-in for socket.io-client in tests (see setup.js). It "connects" on the next tick, records
// what the app emits, answers acknowledgements from `replies`, and lets a test push server events.

export const sockets = [];
/** event → (payload) => reply, for client emits with an acknowledgement. */
export const replies = new Map();

class FakeSocket {
  constructor(opts) {
    this.opts = opts;
    this.handlers = new Map();
    this.connected = false;
    this.active = true;
    this.emitted = [];
    this.connect();
  }

  on(event, fn) {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event).add(fn);
    return this;
  }

  off(event, fn) {
    this.handlers.get(event)?.delete(fn);
    return this;
  }

  removeAllListeners() {
    this.handlers.clear();
    return this;
  }

  fire(event, payload) {
    for (const fn of [...(this.handlers.get(event) ?? [])]) fn(payload);
  }

  connect() {
    this.active = true;
    setTimeout(() => {
      if (!this.active) return;
      this.connected = true;
      this.fire('connect');
    }, 0);
    return this;
  }

  disconnect() {
    this.active = false;
    this.connected = false;
    this.fire('disconnect');
    return this;
  }

  emit(event, payload, ack) {
    this.emitted.push({ event, payload });
    if (typeof ack === 'function') {
      const fn = replies.get(event);
      const reply = fn ? fn(payload) : { ok: true };
      setTimeout(() => ack(reply), 0);
    }
    return this;
  }

  timeout() {
    return { emit: (event, payload, cb) => this.emit(event, payload, (reply) => cb(null, reply)) };
  }
}

export function io(opts) {
  const socket = new FakeSocket(opts);
  sockets.push(socket);
  return socket;
}

/** The most recent socket the app opened. */
export const currentSocket = () => sockets.at(-1);

/** Deliver a server event to the app's socket. */
export function serverEmit(event, payload) {
  currentSocket()?.fire(event, payload);
}

export function resetFakeSockets() {
  sockets.length = 0;
  replies.clear();
}

import WebSocket from 'ws';

export class CDP {
  constructor(url) {
    this.ws = new WebSocket(url, { perMessageDeflate: false, maxPayload: 512 * 1024 * 1024 });
    this.id = 0;
    this.pending = new Map();
    this.listeners = [];
  }
  static async list(endpoint) {
    const r = await fetch(endpoint + '/json/list');
    return await r.json();
  }
  static async version(endpoint) {
    const r = await fetch(endpoint + '/json/version');
    return await r.json();
  }
  static async waitEndpoint(endpoint, ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      try { await CDP.version(endpoint); return true; } catch (e) { await new Promise(r => setTimeout(r, 700)); }
    }
    throw new Error('CDP endpoint never came up: ' + endpoint);
  }
  ready() {
    return new Promise((res, rej) => {
      this.ws.on('open', () => res(true));
      this.ws.on('error', e => rej(e));
      this.ws.on('message', d => {
        let m; try { m = JSON.parse(d.toString()); } catch (e) { return; }
        if (m.id && this.pending.has(m.id)) {
          const p = this.pending.get(m.id); this.pending.delete(m.id);
          if (m.error) p.rej(new Error(JSON.stringify(m.error))); else p.res(m.result);
        } else {
          this.listeners.forEach(l => { try { l(m); } catch (e) {} });
        }
      });
    });
  }
  on(fn) { this.listeners.push(fn); }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }
  sendT(method, params = {}, ms = 20000) {
    return Promise.race([
      this.send(method, params),
      new Promise((res, rej) => setTimeout(() => rej(new Error('cdp timeout: ' + method)), ms))
    ]);
  }
  close() { try { this.ws.close(); } catch (e) {} }
}

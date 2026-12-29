import { DurableObject } from 'cloudflare:workers';
import { newRoom, join, act, view, upgrade, plan, botStep, resume, Oops } from './game.js';

const KEEP = 6 * 3600 * 1000; // 6 小时没动静就清掉房间
const json = (o, status = 200) => Response.json(o, { status, headers: { 'cache-control': 'no-store' } });

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/api/new' && req.method === 'POST') {
      for (let i = 0; i < 12; i++) {
        const code = String(1000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 9000));
        if (await env.ROOM.get(env.ROOM.idFromName(code)).open(code)) return json({ code });
      }
      return json({ error: '房间都占满了，过会儿再试' }, 503);
    }
    const m = url.pathname.match(/^\/api\/room\/(\d{4})$/);
    if (m) {
      const room = env.ROOM.get(env.ROOM.idFromName(m[1]));
      if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') return json({ exists: await room.exists() });
      const from = req.headers.get('origin'); // 只接受本站页面连进来
      if (from && new URL(from).host !== url.host) return new Response('forbidden', { status: 403 });
      return room.fetch(req);
    }
    if (url.pathname.startsWith('/api/')) return json({ error: 'not found' }, 404);
    return env.ASSETS.fetch(req);
  },
};

export class Room extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.s = null;
    ctx.blockConcurrencyWhile(async () => { const s = await ctx.storage.get('s'); this.s = s ? upgrade(s) : null; });
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong')); // 心跳不唤醒房间
  }
  exists() { return !!this.s; }
  async open(code) {
    if (this.s) return false;
    this.s = newRoom(code);
    await this.save();
    return true;
  }
  async save(touch = true) { // 一个闹钟两用：下一个自动步骤，或者到期清房间
    const s = this.s, now = Date.now();
    if (touch) s.touched = now;
    plan(s, now);
    await this.ctx.storage.put('s', s);
    const die = (s.touched ?? now) + KEEP;
    await this.ctx.storage.setAlarm(s.botAt ? Math.min(s.botAt, die) : die);
  }
  async alarm() {
    const s = this.s, now = Date.now();
    if (s && now < (s.touched ?? 0) + KEEP - 1000) {
      if (s.botAt && !this.online().size) { s.botAt = 0; s.paused = true; } // 没人在线就停在原地，有人回来再继续
      if (s.botAt && now >= s.botAt - 20) try { botStep(s, this.online(), now); } catch (e) { s.botAt = 0; console.error(e); }
      await this.save(false);
      return this.broadcast();
    }
    for (const ws of this.ctx.getWebSockets()) try { ws.close(4004, 'expired'); } catch {}
    this.s = null;
    await this.ctx.storage.deleteAll();
  }
  async fetch() {
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    if (!this.s) { server.send(JSON.stringify({ t: 'gone' })); server.close(4004, 'no room'); }
    return new Response(null, { status: 101, webSocket: client });
  }
  online(except) {
    const set = new Set();
    for (const ws of this.ctx.getWebSockets()) if (ws !== except && ws.readyState === 1) { const a = ws.deserializeAttachment(); if (a) set.add(a.id); }
    return set;
  }
  broadcast(except) {
    if (!this.s) return;
    const on = this.online(except), now = Date.now();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except || ws.readyState !== 1) continue;
      const a = ws.deserializeAttachment(), me = a && this.s.players.find(p => p.id === a.id);
      try {
        if (me) ws.send(JSON.stringify({ t: 'state', v: view(this.s, me, on, now) }));
        else if (a) { ws.send(JSON.stringify({ t: 'out' })); ws.close(4001, 'removed'); }
      } catch {}
    }
  }
  async webSocketMessage(ws, raw) {
    let m;
    try { if (typeof raw !== 'string' || raw.length > 12000) return; m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (!this.s) { ws.send(JSON.stringify({ t: 'gone' })); return ws.close(4004, 'no room'); }
    const before = structuredClone(this.s);
    try {
      if (m.t === 'hi') {
        if (typeof m.token !== 'string' || !/^[\w-]{16,64}$/.test(m.token)) return;
        const p = join(this.s, m.token, m.name);
        ws.serializeAttachment({ id: p.id });
        if (this.s.paused) resume(this.s);
      } else {
        const a = ws.deserializeAttachment(), me = a && this.s.players.find(p => p.id === a.id);
        if (!me) return;
        act(this.s, me, m, this.online());
      }
    } catch (e) {
      this.s = before;
      if (!(e instanceof Oops)) console.error(e);
      return ws.send(JSON.stringify({ t: 'err', m: e instanceof Oops ? e.message : '出错了，再点一次' }));
    }
    await this.save();
    this.broadcast();
  }
  async webSocketClose(ws) { this.broadcast(ws); }
  async webSocketError(ws) { this.broadcast(ws); }
}

// 游戏规则：纯函数式地改房间状态 s，不碰网络和存储，方便单独测试。
// 角色：0 平民，1 卧底，2 白板
import { PACKS } from './words.js';
import { NAMES, line, guessWord, chance } from './bots.js';

const range = n => [...Array(n).keys()];
export const maxImp = n => Math.floor((n - 1) / 2);
export const suggest = n => (n < 7 ? 1 : n < 10 ? 2 : n < 14 ? 3 : 4);
export const MAX_PLAYERS = 16;
const TRY_SIZE = 5; // 人不够时补机器人到 5 个，3 个人投一轮就结束了，试不到什么

const rand = n => {
  const a = new Uint32Array(1), lim = 2 ** 32 - (2 ** 32 % n);
  do crypto.getRandomValues(a); while (a[0] >= lim);
  return a[0] % n;
};
const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };

export class Oops extends Error {}
const need = (ok, msg) => { if (!ok) throw new Oops(msg); };

export const newRoom = code => ({
  code, players: [], host: null, nextId: 1, phase: 'lobby', round: 0, used: [],
  cfg: { uc: 1, bl: 0, auto: true, packs: PACKS.map(() => true), timer: 15, custom: [], only: false }, g: null,
});

/* ---------- 进出房间 ---------- */
export function join(s, token, name) {
  let p = s.players.find(x => x.token === token);
  name = [...String(name || '').replace(/\s+/g, ' ').trim()].slice(0, 8).join('');
  if (p) { if (name && s.phase === 'lobby') p.name = unique(s, name, p.id); return p; }
  need(name, '先写个名字');
  if (s.players.length >= MAX_PLAYERS && ['lobby', 'end'].includes(s.phase)) setBots(s, bots(s).length - 1); // 真人优先，机器人让位
  need(s.players.length < MAX_PLAYERS, '房间满了，最多 16 人');
  p = { id: s.nextId++, token, name: unique(s, name), score: 0, no: free(s) };
  s.players.push(p); byNo(s);
  s.host ??= p.id;
  fit(s);
  return p;
}
// 号码 1 到 16，跟着人走，别人离开也不变；牌桌和发言都按号码排
const byNo = s => s.players.sort((a, b) => a.no - b.no);
const free = s => { let k = 1; while (s.players.some(p => p.no === k)) k++; return k; };
export function upgrade(s) { // 老房间里的人还没有号码，补上
  for (const p of s.players) p.no ??= free(s);
  s.g?.seats.forEach((x, i) => { x.no ??= i + 1; });
  return s;
}
const unique = (s, name, self) => {
  const has = n => s.players.some(p => p.id !== self && p.name === n);
  if (!has(name)) return name;
  let k = 2; const base = [...name].slice(0, 6).join('');
  while (has(base + k)) k++;
  return base + k;
};
const fit = s => { // 人数变了，卧底和白板数跟着收
  const n = Math.max(3, s.players.length), c = s.cfg;
  if (c.auto) c.uc = suggest(n);
  c.uc = Math.max(1, Math.min(c.uc, maxImp(n)));
  c.bl = Math.max(0, Math.min(c.bl, 3, maxImp(n) - c.uc));
};
const bots = s => s.players.filter(p => p.bot);
function setBots(s, want) {
  want = Math.max(0, Math.min(want, MAX_PLAYERS - s.players.length + bots(s).length));
  while (bots(s).length > want) { const last = bots(s).reduce((a, b) => (a.id > b.id ? a : b)); s.players = s.players.filter(p => p !== last); }
  while (bots(s).length < want) {
    const name = NAMES.find(n => !s.players.some(p => p.name === n)) ?? unique(s, NAMES[0]);
    s.players.push({ id: s.nextId++, token: null, bot: true, name, score: 0, no: free(s) }); byNo(s);
  }
  fit(s);
}
const drop = (s, id) => {
  s.players = s.players.filter(p => p.id !== id);
  if (s.host === id) s.host = s.players.find(p => !p.bot)?.id ?? null;
  fit(s);
};

/* ---------- 一局 ---------- */
const living = g => g.seats.filter(x => x.alive);
const seat = (g, id) => g?.seats.find(x => x.id === id);

function deal(s) {
  const n = s.players.length, c = s.cfg;
  need(n >= 3, '至少 3 个人才能开局');
  fit(s);
  const mine = c.custom, bank = PACKS.flatMap((p, i) => (c.packs[i] ? p.pairs : []));
  const all = c.only && mine.length ? mine : [...bank, ...mine];
  let fresh = all.filter(p => !s.used.includes(p.join('/')));
  if (!fresh.length) { s.used = []; fresh = all; }
  const pair = fresh[rand(fresh.length)];
  s.used = [...s.used, pair.join('/')].slice(-400);
  const [civ, uw] = rand(2) ? pair : [pair[1], pair[0]];
  const roles = shuffle(range(n).map(i => (i < c.uc ? 1 : i < c.uc + c.bl ? 2 : 0)));
  const seats = s.players.map((p, i) => ({ id: p.id, no: p.no, name: p.name, bot: !!p.bot, role: roles[i], alive: true, ready: !!p.bot }));
  const first = seats.filter(x => x.role !== 2); // 白板不会第一个说
  s.round++;
  s.g = { civ, uw, seats, day: 1, starter: first[rand(first.length)].id, order: [], turn: 0, endsAt: 0, pk: null, votes: {}, tally: null, last: null, guess: null, win: null, note: '' };
  s.phase = 'peek';
}
function startDay(s, now) {
  const g = s.g, n = g.seats.length;
  let k = g.seats.findIndex(x => x.id === g.starter);
  while (!g.seats[k].alive) k = (k + 1) % n;
  g.starter = g.seats[k].id;
  g.order = range(n).map(i => g.seats[(k + i) % n]).filter(x => x.alive).map(x => x.id);
  g.turn = 0; g.pk = null; g.tally = null; s.phase = 'speak';
}
const nextDay = (s, now) => {
  const g = s.g, k = g.seats.findIndex(x => x.id === g.starter);
  g.day++; g.starter = g.seats[(k + 1) % g.seats.length].id; startDay(s, now);
};
export const voters = g => { const a = living(g).map(x => x.id); if (!g.pk) return a; const v = a.filter(i => !g.pk.includes(i)); return v.length ? v : a; };
export const targets = g => g.pk || living(g).map(x => x.id);
const startVote = s => { s.g.votes = {}; s.phase = 'vote'; };
function count(s) { // 投的时候保密（view 只告诉大家谁投完了），开票时公开谁投了谁
  const g = s.g, c = {};
  for (const t of Object.values(g.votes)) c[t] = (c[t] || 0) + 1;
  const m = Math.max(0, ...Object.values(c));
  g.tally = { count: c, by: { ...g.votes }, miss: voters(g).filter(i => !g.votes[i]), top: m ? targets(g).filter(i => c[i] === m) : [] };
  g.votes = {};
  s.phase = 'tally';
}
const judge = g => {
  const a = living(g), civ = a.filter(x => x.role === 0).length, bad = a.length - civ;
  return !bad ? 'civ' : bad >= civ ? (a.some(x => x.role === 1) ? 'uc' : 'bl') : null;
};
export const isWinner = (g, x) => g.win === 'civ' ? x.role === 0 : g.win === 'uc' ? x.role === 1 || (x.role === 2 && x.alive) : x.role === 2 && (x.alive || g.last === x.id);
function finish(s, w) {
  const g = s.g; if (g.win) return;
  g.win = w;
  for (const x of g.seats) if (isWinner(g, x)) { const p = s.players.find(p => p.id === x.id); if (p) p.score += w === 'civ' ? 1 : 3; }
}
function kill(s, id) {
  const g = s.g, x = seat(g, id);
  x.alive = false; g.last = id; g.guess = null; s.phase = 'out';
  if (x.role !== 2) { const w = judge(g); if (w) finish(s, w); }
}
const norm = t => String(t).toLowerCase().replace(/[\s\-·。，,.!！?？]/g, '');
function guess(s, text) {
  const g = s.g; text = [...String(text)].slice(0, 20).join('');
  const ok = !!norm(text) && norm(text) === norm(g.civ);
  g.guess = { ok, text };
  if (ok) finish(s, 'bl'); else { const w = judge(g); if (w) finish(s, w); }
}

/* ---------- 每一步怎么往下走：手点和到时自动走的是同一套 ---------- */
const guessing = g => seat(g, g.last)?.role === 2 && !g.guess;
const nextTurn = s => { const g = s.g; if (++g.turn >= g.order.length) { g.turn = g.order.length - 1; startVote(s); } };
function afterTally(s, now) { // 开票之后：出局、加赛或没人出局
  const g = s.g;
  if (g.tally.top.length === 1) kill(s, g.tally.top[0]);
  else if (g.pk || !g.tally.top.length) nextDay(s, now);
  else { g.pk = g.tally.top; g.order = g.pk; g.turn = 0; g.tally = null; s.phase = 'speak'; }
}
const afterOut = (s, now) => { if (s.g.win) s.phase = 'end'; else nextDay(s, now); };
function timeUp(s, now) {
  const g = s.g;
  if (s.phase === 'peek') startDay(s, now);
  else if (s.phase === 'speak') nextTurn(s);
  else if (s.phase === 'vote') count(s); // 没投的算弃票
  else if (s.phase === 'tally') afterTally(s, now);
  else if (s.phase === 'out') { if (guessing(g)) guess(s, ''); else afterOut(s, now); }
}

/* ---------- 玩家操作。online 是在线的玩家 id 集合 ---------- */
export function act(s, me, m, online, now = Date.now()) {
  const g = s.g, boss = s.host === me.id || !online.has(s.host), mine = seat(g, me.id);
  const host = () => need(boss, '只有房主能点');
  const at = (...ph) => need(ph.includes(s.phase), '慢了一步，已经到下一步了');
  switch (m.t) {
    case 'cfg': {
      host(); at('lobby', 'end');
      const c = s.cfg, v = m.v;
      if (m.k === 'uc' && Number.isInteger(v)) { c.uc = v; c.auto = false; }
      if (m.k === 'bl' && Number.isInteger(v)) c.bl = v;
      if (m.k === 'timer' && [0, 15, 30, 60].includes(v)) c.timer = v;
      if (m.k === 'only') c.only = !!v;
      if (m.k === 'bots' && Number.isInteger(v)) setBots(s, v);
      if (m.k === 'pack' && c.packs[v] !== undefined) { c.packs[v] = !c.packs[v]; if (!c.packs.some(Boolean)) c.packs[v] = true; }
      if (m.k === 'custom' && Array.isArray(v)) c.custom = v.slice(0, 200).filter(p => Array.isArray(p) && p.length === 2 && p.every(w => typeof w === 'string' && w.trim() && w.length <= 12) && p[0] !== p[1]).map(p => [p[0].trim(), p[1].trim()]);
      fit(s); break;
    }
    case 'start': host(); at('lobby', 'end'); deal(s); break;
    case 'try': host(); at('lobby', 'end'); if (s.players.length < 3) setBots(s, bots(s).length + TRY_SIZE - s.players.length); deal(s); break;
    case 'lobby': host(); s.phase = 'lobby'; s.g = null; fit(s); break;
    case 'zero': host(); at('lobby', 'end'); s.players.forEach(p => { p.score = 0; }); break;
    case 'kick': host(); at('lobby', 'end'); need(m.id !== me.id, '不能移出自己'); drop(s, m.id); break;
    case 'no': { // 换号：空号直接拿，有人就对换
      at('lobby', 'end'); need(Number.isInteger(m.v) && m.v >= 1 && m.v <= MAX_PLAYERS, '号码是 1 到 16');
      const other = s.players.find(p => p.no === m.v);
      if (other) other.no = me.no;
      me.no = m.v; byNo(s); break;
    }
    case 'leave': at('lobby', 'end'); drop(s, me.id); break;
    case 'claim': need(boss, '房主还在线'); s.host = me.id; break;
    case 'ready': at('peek'); need(mine, '下一局再加入'); mine.ready = true; if (g.seats.every(x => x.ready)) startDay(s, now); break;
    case 'begin': host(); at('peek'); startDay(s, now); break;
    case 'next':
      at('speak'); need(m.turn === g.turn, '已经是下一位了'); need(boss || g.order[g.turn] === me.id, '还没轮到你');
      nextTurn(s); break;
    case 'tovote': host(); at('speak'); startVote(s); break;
    case 'vote':
      at('vote'); need(voters(g).includes(me.id), '这轮你不投票'); need(targets(g).includes(m.id) && m.id !== me.id, '不能投这个人');
      g.votes[me.id] = m.id;
      if (voters(g).every(i => g.votes[i])) count(s);
      break;
    case 'count': host(); at('vote'); need(Object.keys(g.votes).length, '还没人投票'); count(s); break;
    case 'after': host(); at('tally'); afterTally(s, now); break;
    case 'guess': at('out'); need(g.last === me.id && mine.role === 2 && !g.guess, '现在不能猜'); guess(s, m.text ?? ''); break;
    case 'noguess': host(); at('out'); need(seat(g, g.last).role === 2 && !g.guess, '已经猜过了'); guess(s, ''); break;
    case 'day': host(); at('out'); need(!guessing(g), '等白板猜词'); afterOut(s, now); break;
    default: throw new Oops('不认识的操作');
  }
}

/* ---------- 自动步骤：机器人的动作，和每一步的倒计时。状态变了就排好下一步，到点由 worker 的闹钟执行 ---------- */
function botTurn(s, now) { // 接下来哪个机器人该做什么
  const g = s.g, bot = id => s.players.find(p => p.id === id && p.bot);
  if (s.phase === 'speak') { const p = bot(g.order[g.turn]); return p && { p, m: () => ({ t: 'next', turn: g.turn }), at: now + 2600 + Math.random() * 1200, say: true }; }
  if (s.phase === 'vote') {
    const left = voters(g).filter(i => !g.votes[i]).map(bot).filter(Boolean); if (!left.length) return null;
    const p = chance(left); return { p, m: () => ({ t: 'vote', id: chance(targets(g).filter(i => i !== p.id)) }), at: now + 300 + Math.random() * Math.min(1500, 6000 / left.length) };
  }
  if (s.phase === 'out' && guessing(g)) { const p = bot(g.last); return p && { p, m: () => ({ t: 'guess', text: guessWord(g) }), at: now + 3000 }; }
  return null;
}
const MIN_GUESS = 30; // 猜词要打字，至少给 30 秒
export function plan(s, now = Date.now()) {
  const g = s.g;
  if (!g || s.phase === 'end') { s.stage = s.botKey = ''; s.botAt = 0; if (g) g.endsAt = 0; return; }
  const ask = s.phase === 'out' && guessing(g), stage = [s.round, s.phase, g.day, g.turn, g.pk?.join('.'), ask].join('|'), key = stage + '|' + Object.keys(g.votes).length;
  if (stage !== s.stage) { s.stage = stage; g.endsAt = s.cfg.timer ? now + 1000 * (ask ? Math.max(MIN_GUESS, s.cfg.timer) : s.cfg.timer) : 0; }
  if (key === s.botKey) return;
  s.botKey = key;
  const b = botTurn(s, now), end = g.endsAt ? g.endsAt + (s.phase === 'vote' || ask ? 1300 : 400) : 0; // 投票和猜词多等一下，收手机在最后一刻自动交上来的
  s.botDo = b && (!end || b.at < end) ? 'bot' : 'time';
  s.botAt = s.botDo === 'bot' ? b.at : end;
  g.say = b?.say ? line(g) : null;
}
export function botStep(s, online, now = Date.now()) {
  const todo = s.botDo; s.botAt = 0;
  if (todo === 'time') return timeUp(s, now);
  const b = botTurn(s, now);
  if (b) act(s, b.p, b.m(), online, now);
}
export const resume = s => { s.paused = false; s.stage = s.botKey = ''; }; // 停过之后重新计时

/* ---------- 每个人只收到自己该看到的 ---------- */
export function view(s, me, online, now = Date.now()) {
  const g = s.g, end = !!g?.win, mine = seat(g, me.id);
  return {
    code: s.code, me: me.id, host: s.host, boss: s.host === me.id || !online.has(s.host), phase: s.phase, round: s.round, now,
    cfg: { ...s.cfg, custom: s.cfg.custom.length, max: maxImp(Math.max(3, s.players.length)) },
    players: s.players.map(p => ({ id: p.id, no: p.no, name: p.name, bot: !!p.bot, score: p.score, on: !!p.bot || online.has(p.id) })),
    g: g && {
      day: g.day, order: g.order, turn: g.turn, say: g.say ?? null, endsAt: g.endsAt, pk: g.pk, last: g.last, guess: g.guess, win: g.win,
      seats: g.seats.map(x => ({ id: x.id, no: x.no, name: x.name, bot: !!x.bot, alive: x.alive, ready: x.ready, on: !!x.bot || online.has(x.id), voted: !!g.votes[x.id], role: end || !x.alive ? x.role : null, won: end ? isWinner(g, x) : null })),
      my: mine ? { word: mine.role === 2 ? null : mine.role === 1 ? g.uw : g.civ, vote: g.votes[me.id] ?? null, canVote: s.phase === 'vote' && voters(g).includes(me.id), guess: s.phase === 'out' && g.last === me.id && mine.role === 2 && !g.guess } : null,
      targets: s.phase === 'vote' ? targets(g) : [], left: s.phase === 'vote' ? voters(g).filter(i => !g.votes[i]) : [],
      tally: s.phase === 'tally' ? g.tally : null, words: end ? [g.civ, g.uw] : null,
    },
  };
}

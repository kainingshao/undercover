{
const $ = (s, r = document) => r.querySelector(s), app = $('#app'), net = $('#net');
const PACKS = ['吃喝', '日用', '人物', '地方', '自然', '打工上网'], ROLE = ['平民', '卧底', '白板'];

/* ---------- 本机记住的东西：身份令牌、名字、房间、自己出的题 ---------- */
let L = { token: '', name: '', code: '', custom: '' };
try { L = { ...L, ...JSON.parse(localStorage.getItem('wodi')) }; } catch {}
const keep = () => { try { localStorage.setItem('wodi', JSON.stringify(L)); } catch {} };
if (!/^[\w-]{16,64}$/.test(L.token)) { L.token = [...crypto.getRandomValues(new Uint8Array(20))].map(b => b.toString(16).padStart(2, '0')).join(''); keep(); }

let sentAt = 0;          // 自己上次点按钮的时间
let V = null;            // 服务器发来的房间状态
let skew = 0;            // 服务器时间减本机时间
let sel = null, again = false, peeked = false, revote = false, arm = null, busy = false, solo = false, asked = 0, openCustom = false, homeErr = '', dirty = false;
const hashCode = () => /^#\d{4}$/.test(location.hash) ? location.hash.slice(1) : '';
const link = () => `${location.origin}/#${V.code}`;
const send = m => { sentAt = Date.now(); if (ws?.readyState === 1) ws.send(JSON.stringify(m)); else toast('还没连上，稍等一下'); };

/* ---------- 连接：心跳、断线重连 ---------- */
let ws = null, want = '', tries = 0, timer = 0, pongAt = 0, tt = 0;
const toast = (m, ms = 2600) => { net.textContent = m; clearTimeout(tt); if (ms) tt = setTimeout(() => { net.textContent = ''; }, ms); };
function connect(code, name) {
  clearTimeout(timer); want = code;
  const w = ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/room/${code}`);
  w.onopen = () => { pongAt = Date.now(); w.send(JSON.stringify({ t: 'hi', token: L.token, name })); };
  w.onmessage = e => {
    if (w !== ws) return;
    pongAt = Date.now();
    if (e.data === 'pong') return;
    const m = JSON.parse(e.data);
    if (m.t === 'state') { if (tries) toast('连上了', 1200); tries = 0; busy = false; take(m.v); }
    if (m.t === 'err') { busy = false; if (V) toast(m.m); else quit(m.m); }
    if (m.t === 'gone') quit('这个房间已经关了');
    if (m.t === 'out') quit('你已经离开房间');
  };
  w.onclose = () => { if (w !== ws || !want) return; tries++; if (V) toast('断线了，正在重连', 0); if (!V && tries > 4) return quit('连不上，检查一下网络'); timer = setTimeout(() => connect(want), Math.min(5000, 400 * 2 ** (tries - 1))); };
}
const quit = msg => { want = ''; solo = false; clearTimeout(timer); const w = ws; ws = null; try { w?.close(); } catch {} V = null; busy = false; L.code = ''; keep(); homeErr = msg || ''; history.replaceState(null, '', location.pathname); net.textContent = ''; render(true); };
setInterval(() => { if (ws?.readyState !== 1) return; if (Date.now() - pongAt > 32000) { ws.close(); return; } ws.send('ping'); }, 12000);
const wake = () => { if (document.hidden) { drop(); return; } awake(); if (!want) return; if (ws?.readyState === 1) { const t = Date.now(); ws.send('ping'); setTimeout(() => { if (pongAt < t && ws) { const w = ws; w.onclose = null; try { w.close(); } catch {} connect(want); } }, 2500); } else if (ws?.readyState !== 0) connect(want); };
document.addEventListener('visibilitychange', wake); addEventListener('online', wake);
let lock = null; const awake = async () => { try { if (V && !document.hidden && (!lock || lock.released)) lock = await navigator.wakeLock?.request('screen'); } catch {} };

/* ---------- 收到新状态 ---------- */
const keyOf = v => v ? [v.phase, v.round, v.g?.day, v.g?.turn, v.g?.pk?.join(), !!v.g?.guess].join('|') : 'home';
function take(v) {
  const old = V; V = v; skew = v.now - Date.now();
  if (L.code !== v.code) { L.code = v.code; keep(); }
  if (hashCode() !== v.code) history.replaceState(null, '', '#' + v.code);
  if (keyOf(old) !== keyOf(v)) {
    sel = null; revote = false; arm = null;
    if (old && old.phase !== v.phase && Date.now() - sentAt > 1000) autoAt = Date.now(); // 画面不是自己点出来的
    if (old?.round !== v.round || v.phase === 'lobby') peeked = false;
    if (v.phase !== 'speak') again = false;
    if (v.phase === 'speak' && v.g.order[v.g.turn] === v.me || v.phase === 'vote' && v.g.my?.canVote) try { navigator.vibrate?.(180); } catch {}
  }
  const was = old?.code === v.code ? myNo(old) : null, now = myNo(v), box = $('#num');
  if (was && was !== now) { toast(asked === now ? `你现在是 ${now} 号${v.phase === 'end' ? '，下一局生效' : ''}` : `有人和你换了号，你现在是 ${now} 号`, 3200); asked = 0; }
  if (box.open) { if (v.phase === 'lobby' || v.phase === 'end') $('#numb').innerHTML = numbers(); else box.close(); }
  if (solo && v.phase === 'lobby') { solo = false; send({ t: 'try' }); }
  awake(); render();
}

/* ---------- 画面 ---------- */
const who = id => V.g?.seats.find(x => x.id === id) || V.players.find(x => x.id === id);
const no = id => who(id)?.no;
const nm = id => { const x = who(id); return x ? `${x.no}号 ${esc(x.name)}` : '有人'; };
const myNo = v => v?.players.find(p => p.id === v.me)?.no;
const numbers = () => range(16).map(i => { const p = V.players.find(p => p.no === i + 1), me = p?.id === V.me; return `<button id="k${i + 1}" data-a="takeno" data-v="${i + 1}" aria-pressed="${me}"><b>${i + 1}</b><small>${me ? '我' : p ? esc(p.name) : '空着'}</small></button>`; }).join('');
const names = ids => ids.map(nm).join('、');
const left = () => Math.max(0, Math.ceil((V.g.endsAt - Date.now() - skew) / 1000));
const cd = after => V.g?.endsAt ? `<b class="cd${left() <= 5 ? ' hot' : ''}" data-sec>${left()}</b> 秒后${after}` : '';
const TICK = '<span class="tick"><svg viewBox="0 0 14 14"><path d="M2 7.5l3.4 3.4L12 3.6" fill="none" stroke="#fff6e6" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
const base = '<svg viewBox="0 0 400 400" aria-hidden="true"><use href="#steamer"/></svg>';
const table = (seats, opt, mid, look) => {
  const n = seats.length, w = Math.min(21, 213.6 / n * .93), li = seats.findIndex(x => x.id === look);
  return `<div class="st pic">${base}${seats.map((x, i) => {
    const o = opt(x), p = pos(i, n), t = li < 0 || li === i ? pos((i + 1) % n, n) : pos(li, n), tag = o.act ? 'button' : 'div';
    return `<${tag} class="seat${o.on ? ' on' : ''}${x.id === V.me ? ' me' : ''}${x.on ? '' : ' off'}" style="left:${p[0].toFixed(2)}%;top:${p[1].toFixed(2)}%;width:${w.toFixed(1)}%"${o.act ? ` data-a="${o.act}" data-v="${x.id}" id="s${x.id}" aria-pressed="${!!o.on}"${o.off ? ' disabled' : ''}` : ''}>${bun(x.id - 1, { look: li === i ? [0, 1] : toward(p, t), dead: o.dead ?? !x.alive, role: x.role, sweat: li === i, bot: x.bot })}${o.tick ? TICK : ''}${n > 10 ? '' : `<em>${x.no}</em>`}<span>${esc([...x.name].slice(0, n > 10 ? 3 : 6).join(''))}</span></${tag}>`;
  }).join('')}${n > 10 ? seats.map((x, i) => { const a = (i / n * 360 - 90) * Math.PI / 180; return `<em class="rim${opt(x).on ? ' on' : ''}" style="left:${(50 + 46 * Math.cos(a)).toFixed(2)}%;top:${(50 + 46 * Math.sin(a)).toFixed(2)}%">${x.no}</em>`; }).join('') : ''}${mid}</div>`;
};
const mid = (big, small = '') => `<div class="mid"><b>${big}</b>${small ? `<small>${small}</small>` : ''}</div>`;
const lidbox = () => `<div class="st lb pic">${base}<div class="mid" aria-live="assertive"><div class="word" id="word"></div><small id="wnote"></small></div><button class="lid" data-hold tabindex="-1" aria-label="按住看词"><svg viewBox="0 0 400 400" aria-hidden="true"><use href="#lid"/></svg><span>${nm(V.me)}</span></button></div>`;
const btn = (a, t, c = 'b', x = '') => `<button class="${c}" data-a="${a}" ${x}>${t}</button>`;
const step = (k, v, lo, hi) => `<div class="step"><button id="${k}-" data-a="cfg" data-k="${k}" data-v="${v - 1}" aria-label="减少"${v <= lo ? ' disabled' : ''}>−</button><output>${v}</output><button id="${k}+" data-a="cfg" data-k="${k}" data-v="${v + 1}" aria-label="增加"${v >= hi ? ' disabled' : ''}>+</button></div>`;
const chips = (k, v, opts) => `<div class="chips">${opts.map(([a, b]) => `<button id="${k}${a}" data-a="cfg" data-k="${k}" data-v="${a}" aria-pressed="${v === a}">${b}</button>`).join('')}</div>`;
const qr = () => { const q = qrcode(0, 'M'); q.addData(link()); q.make(); return `<div class="qr" role="img" aria-label="房间二维码">${q.createSvgTag({ cellSize: 4, margin: 0, scalable: true })}</div>`; };
const invite = () => `${qr()}<div class="code">${V.code}</div><p>扫码进房，或者打开 ${esc(location.host)} 输入 ${V.code}</p>`;
const lost = () => V.boss && V.host !== V.me ? `<p class="sub">房主掉线了，现在谁都可以往下点。</p><div class="acts">${btn('claim', '我来当房主', 'g')}</div>` : '';
const pairs = () => L.custom.split('\n').map(l => l.trim().split(/\s*[\/／,，、|]\s*|\s+/).filter(Boolean)).filter(p => p.length === 2 && p[0] !== p[1]);
const wait = t => `<p class="sub">${t}</p>`;

const S = {
  home() {
    const code = hashCode(), c = [50, 48.5];
    return `<h1 class="home1" tabindex="-1">谁是卧底</h1><div class="st hero pic">${base}${range(6).map(i => { const p = pos(i + .5, 6); return `<div class="seat" style="left:${p[0]}%;top:${p[1]}%;width:27%">${bun(i, { look: toward(p, c) })}</div>`; }).join('')}<div class="seat" style="left:50%;top:48.5%;width:30%">${bun(3, { look: [4, 0], sweat: true })}</div></div>
    <form class="slip f" id="jf"><p class="err" role="alert"${homeErr ? '' : ' hidden'}>${esc(homeErr)}</p>
    <label for="name">你的名字</label><input id="name" class="in" maxlength="8" autocomplete="nickname" value="${esc(L.name)}" placeholder="大家怎么叫你">
    ${code ? `<div style="height:14px"></div><button class="b" id="go"${busy ? ' disabled' : ''}>进 ${code} 房间</button><div style="height:4px"></div><button type="button" class="chg" data-a="nocode" style="border:0;background:none;min-height:44px;width:100%;text-decoration:underline">不进这个房间</button>`
      : `<div style="height:14px"></div><button type="button" class="b" data-a="create"${busy ? ' disabled' : ''}>开个房间</button>
    <label for="rcode">或者输房间码</label><div style="display:grid;grid-template-columns:1fr auto;gap:10px"><input id="rcode" class="in" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" placeholder="4 位数"><button class="b" id="go" style="width:auto;padding-inline:26px"${busy ? ' disabled' : ''}>进房</button></div><button type="button" class="chg" data-a="solo" style="border:0;background:none;min-height:44px;width:100%;margin-top:6px;text-decoration:underline"${busy ? ' disabled' : ''}>一个人先试玩，机器人陪你</button>`}</form>`;
  },
  lobby() {
    const c = V.cfg, n = V.players.length, more = 3 - n, nb = V.players.filter(p => p.bot).length;
    return `<h1 tabindex="-1">房间 ${V.code}</h1><div class="slip f join">${invite()}<div class="two" style="width:100%"><button class="b" data-a="share">发链接</button><button class="b" data-a="copy">复制链接</button></div></div>
    <div class="ppl">${V.players.map(p => `<div class="${p.on ? '' : 'off '}${p.id === V.me ? 'me' : ''}">${p.id === V.me ? '<button class="mine" data-a="number" id="mine" aria-label="改我的号码"></button>' : ''}${bun(p.id - 1, { bot: p.bot })}<em>${p.no}</em><span>${esc(p.name)}</span><small>${p.id === V.me ? '<u>改号码</u>' : arm === p.id ? '再点移出' : p.id === V.host ? '房主' : p.bot ? '机器人' : p.on ? '' : '掉线'}</small>${V.boss && p.id !== V.me ? `<button data-a="kick" data-v="${p.id}" aria-label="移出 ${esc(p.name)}"><i>×</i></button>` : ''}</div>`).join('')}</div>
    ${V.boss ? `${more > 0 ? wait(`再来 ${more} 个人就能开，也可以先试玩`) : ''}<div class="acts">${more > 0 ? btn('try', `补 ${5 - n} 个机器人，开始试玩`) : btn('start', nb ? `${n - nb} 个人加 ${nb} 个机器人，开始` : `${n} 个人，开始发词`)}</div>${lost()}
    <div class="slip"><div class="row"><b>卧底<small>${c.auto ? '按人数自动调' : '固定人数'}</small></b>${step('uc', c.uc, 1, c.max - c.bl)}</div>
    <div class="row"><b>机器人<small>自动发言和投票，凑人数用</small></b>${step('bots', nb, 0, 16 - n + nb)}</div>
    <div class="row"><b>白板<small>没有词的人，5 人以上可加</small></b>${step('bl', c.bl, 0, Math.min(3, c.max - c.uc))}</div>
    <div class="row"><b>词库</b><div class="chips">${PACKS.map((p, i) => `<button id="p${i}" data-a="cfg" data-k="pack" data-v="${i}" aria-pressed="${c.packs[i]}">${p}</button>`).join('')}</div></div>
    <div class="row"><b>每步限时<small>看词、发言、投票、开票，时间到自动往下走</small></b>${chips('timer', c.timer, [[15, '15 秒'], [30, '30 秒'], [60, '60 秒'], [0, '手动']])}</div>
    <details${openCustom ? ' open' : ''} id="cd"><summary>自己出题</summary><p class="hint">一行一组，两个词用空格或斜杠隔开。出题的人知道答案，最好别参加。</p><textarea id="custom" placeholder="热干面 炸酱面&#10;广场舞 蹦迪" spellcheck="false">${esc(L.custom)}</textarea><p class="hint">已放进 ${c.custom} 组</p>${chips('only', c.only, [[false, '和词库混着抽'], [true, '只用我的词']])}<div style="height:12px"></div></details></div>`
      : wait(more > 0 ? `再来 ${more} 个人就能开局` : `等 ${nm(V.host)} 开局`) + `<p class="sub">${c.uc} 个卧底${c.bl ? `，${c.bl} 个白板` : ''}，${c.timer ? `每步 ${c.timer} 秒，自动往下走` : '每步手动点'}</p>`}
    <div class="acts">${btn('leave', arm === 'me' ? '再点一次离开' : '离开房间', 'g')}</div>`;
  },
  peek() {
    const g = V.g, me = g.seats.find(x => x.id === V.me), rest = g.seats.filter(x => !x.ready), sub = `第 ${V.round} 局，${g.seats.length} 人，${V.cfg.uc} 个卧底${V.cfg.bl ? `，${V.cfg.bl} 个白板` : ''}`;
    const force = V.boss && rest.length && (!me || me.ready) ? btn('begin', '不等了，开始发言', 'g') : '';
    if (!me) return `<h1 tabindex="-1">这局先围观</h1>${wait('下一局你就上桌。')}${table(g.seats, x => ({ tick: x.ready }), mid('看词中', `还差 ${rest.length} 人`), null)}${g.endsAt ? wait(cd('开始发言')) : ''}<div class="acts">${force}</div>${lost()}`;
    return `<h1 tabindex="-1">${me.ready ? `你是 ${no(V.me)} 号，记住你的词` : `你是 ${no(V.me)} 号，看看你的词`}</h1>${wait(g.endsAt ? cd('开始发言') : sub)}${lidbox()}<div class="acts">${btn('', '按住看词', 'b hold', 'data-hold')}${me.ready ? '' : btn('ready', '记住了', 'g', `data-next ${peeked ? '' : 'disabled'}`)}${force}</div>${me.ready ? wait(`等 ${names(rest.map(x => x.id))} 看完`) : g.endsAt ? wait(sub) : ''}${lost()}`;
  },
  speak() {
    const g = V.g, cur = g.order[g.turn], me = cur === V.me, last = g.turn + 1 >= g.order.length;
    if (again && g.my) return `<h1 tabindex="-1">${me ? '轮到你说了' : '你的词'}</h1>${lidbox()}<div class="acts">${btn('', '按住看词', 'b hold', 'data-hold')}${btn('again', '回到牌桌', 'g')}</div>`;
    const t = left(), auto = !!g.endsAt, two = [], main = [];
    if (me) (auto ? two : main).push(btn('next', auto ? (last ? '提前说完，投票' : '提前说完') : last ? '说完了，去投票' : '说完了', auto ? 'g' : 'b'));
    else if (V.boss) (auto ? two : main).push(btn('next', last ? (auto ? '马上投票' : '都说完了，投票') : auto ? '跳到下一位' : `下一位：${nm(g.order[g.turn + 1])}`, auto ? 'g' : 'b'));
    if (g.my) two.unshift(btn('again', '看我的词', 'g'));
    if (V.boss && !last) two.push(btn('tovote', '直接投票', 'g'));
    const soon = g.order[g.turn + 1] === V.me ? '，下一位就是你' : '';
    return `<h1 tabindex="-1">${me ? '轮到你说了' : `${nm(cur)} 在说`}</h1>${wait(g.pk ? '平票加赛，各再说一句' : `第 ${g.day} 轮，第 ${g.turn + 1} 位，共 ${g.order.length} 位${soon}`)}
    ${table(g.seats, x => ({ on: x.id === cur }), g.say ? `<div class="mid"><b class="say">${esc(g.say)}</b></div>` : g.endsAt ? `<div class="mid"><b class="num${t <= 5 ? ' hot' : ''}" data-sec>${t}</b><small>${last ? '秒后投票' : '秒后换人'}</small></div>` : mid(`第 ${g.day} 轮`, `还剩 ${g.seats.filter(x => x.alive).length} 人`), cur)}
    <div class="acts">${main.join('')}${two.length ? `<div class="two">${two.join('')}</div>` : ''}</div>${lost()}`;
  },
  vote() {
    const g = V.g, my = g.my, done = my?.vote != null && !revote, wl = g.left.length, tick = x => x.voted;
    const force = V.boss && wl && g.seats.some(x => x.voted) && (!my?.canVote || done) ? btn('count', '不等了，开票', 'g') : '';
    if (my?.canVote && !done) return `<h1 tabindex="-1">你怀疑谁？</h1>${wait(`${g.pk ? `平票加赛，只能投 ${names(g.pk)}` : '现在保密，开票时公开谁投了谁'}${g.endsAt ? `<br>${cd(sel ? '自动投出，然后开票' : '开票，不选算弃票')}` : ''}`)}${table(g.seats, x => ({ act: 'pick', on: sel === x.id, off: x.id === V.me || !g.targets.includes(x.id) }), mid(sel ? nm(sel) : '谁？'), sel)}<div class="acts">${btn('vote', sel ? `投给 ${nm(sel)}` : '先点一个人', 'b', sel ? '' : 'disabled')}</div>`;
    return `<h1 tabindex="-1">${done ? '投好了' : '投票中'}</h1>${wait((done ? (g.endsAt ? '全投完会马上开票' : `还差 ${wl} 人，全投完自动开票`) : !my ? '这局你在围观' : g.pk?.includes(V.me) ? '你在加赛里，等别人投' : '你已经出局，看他们投') + (g.endsAt ? `<br>${cd('开票')}` : ''))}${table(g.seats, x => ({ tick: tick(x) }), mid(wl, '人还没投'), null)}<div class="acts">${force}${done ? btn('revote', '改票', 'g') : ''}</div>${lost()}`;
  },
  tally() {
    const g = V.g, { count, by, miss, top } = g.tally, m = Math.max(...Object.values(count)), rows = Object.entries(count).map(([i, c]) => [+i, c]).sort((a, b) => b[1] - a[1]);
    const then = !top.length || g.pk && top.length > 1 ? '开始下一轮' : top.length === 1 ? `咬开 ${nm(top[0])}` : `让 ${top.length} 人加赛`;
    return `<h1 tabindex="-1">${!top.length ? '没人投票' : top.length > 1 ? '平票了' : `${top[0] === V.me ? '你' : nm(top[0])} 票最多`}</h1>${g.endsAt ? wait(cd(then)) : ''}<div class="slip" style="padding-top:12px">${rows.map(([i, c]) => `<div class="bar${top.includes(i) ? ' top' : ''}"><span>${nm(i)}</span><i style="width:${c / m * 100}%"></i><b>${c}</b><small>${names(Object.keys(by).filter(k => by[k] === i).map(Number))} 投的</small></div>`).join('')}${miss.length ? `<p class="hint">${names(miss)} 没投</p>` : ''}</div>
    ${V.boss ? `<div class="acts">${btn('after', top.length === 1 ? `咬开 ${nm(top[0])}` : !top.length ? '没人出局，下一轮' : g.pk ? '又平票，没人出局' : `${top.length} 人加赛`)}</div>` : g.endsAt ? '' : wait(top.length === 1 ? `等 ${nm(V.host)} 咬开` : `等 ${nm(V.host)} 继续`)}${lost()}`;
  },
  out() {
    const g = V.g, x = g.seats.find(s => s.id === g.last), hold = x.role === 2 && !g.guess, me = x.id === V.me, alive = g.seats.filter(s => s.alive).length;
    return `<h1 tabindex="-1">${me ? '你出局了，你' : nm(x.id) + ' '}是${ROLE[x.role]}</h1><div class="big pic">${bun(x.id - 1, { dead: true, role: x.role, bot: x.bot })}</div>
    ${g.my?.guess ? `<form class="slip f" id="gf"><label for="guess">猜一次平民的词，猜中直接赢${g.endsAt ? `<br>${cd('自动交上去')}` : ''}</label><input id="guess" autocomplete="off" maxlength="20" style="margin-bottom:12px"><button class="b">就猜这个</button></form>` : ''}
    ${hold ? (me ? '' : wait(`等 ${nm(x.id)} 猜平民的词，猜中就赢${g.endsAt ? `<br>${cd('跳过')}` : ''}`)) + (V.boss && !me ? `<div class="acts">${btn('noguess', '不等了，跳过猜词', 'g')}</div>` : '')
      : `<p class="sub">${g.guess ? (g.guess.text ? `猜的是「${esc(g.guess.text)}」，${g.guess.ok ? '猜中了！' : '没猜中。'}` : '没有猜词。') : ''}${g.win ? '' : `还剩 ${alive} 人，坏包子还在笼里。`}${g.endsAt ? `<br>${cd(g.win ? '看结果' : `开始第 ${g.day + 1} 轮`)}` : ''}</p>${V.boss ? `<div class="acts">${btn('day', g.win ? '看结果' : `开始第 ${g.day + 1} 轮`)}</div>` : g.endsAt ? '' : wait(`等 ${nm(V.host)} 继续`)}`}${lost()}`;
  },
  end() {
    const g = V.g, [civ, uw] = g.words;
    return `<h1 tabindex="-1">${{ civ: '平民赢了', uc: '卧底赢了', bl: g.guess?.ok ? '白板猜中，赢了' : '白板赢了' }[g.win]}</h1>${table(g.seats, x => ({ dead: !x.won, on: x.role === 1 }), `<div class="mid ws"><small>平民词</small><b>${esc(civ)}</b><small>卧底词</small><b class="u">${esc(uw)}</b></div>`, null)}
    <div class="acts">${V.boss ? btn(V.players.length < 3 ? 'try' : 'start', V.players.length < 3 ? '补机器人，再来一局' : '再来一局') + btn('lobby', '改设置或换人', 'g') : wait(`等 ${nm(V.host)} 开下一局`) + btn('number', '改我的号码', 'g')}</div>${lost()}
    <div class="slip">${[...g.seats].map(x => ({ x, p: V.players.find(p => p.id === x.id) })).sort((a, b) => (b.p?.score ?? -1) - (a.p?.score ?? -1)).map(({ x, p }) => `<div class="who">${bun(x.id - 1, { role: x.role, dead: !x.won, bot: x.bot })}<span>${nm(x.id)}</span><span class="r${x.role}">${ROLE[x.role]}</span><small>${p ? `共 ${p.score} 分` : '走了'}</small></div>`).join('')}</div>
    <div class="acts two">${V.boss ? btn('zero', '积分清零', 'g') : ''}${btn('leave', arm === 'me' ? '再点一次离开' : '离开房间', 'g')}</div>`;
  },
};

let shown = '', html = '', timedOut = 0, autoAt = 0;
function render(force) {
  const typing = document.activeElement?.matches?.('#app input,#app textarea'), k = again ? 'again' + V.round : keyOf(V) + (V?.g?.my?.vote != null) + revote; // 回看词时，别人换人发言不打断
  if ($('.lb.up') && k === shown || typing && k === shown && !force) { dirty = true; return; } // 正看着词或正打字，等一下再画
  dirty = false;
  const scr = V ? V.phase : 'home', h = S[scr](), f = document.activeElement?.id;
  $('#rc').hidden = !V || scr === 'lobby'; $('#rc').textContent = V ? V.code : '';
  $('.home').style.visibility = scr === 'home' ? 'hidden' : '';
  document.title = V ? `谁是卧底 ${V.code}` : '谁是卧底';
  if (h === html && k === shown) return;
  html = h; app.className = scr === 'lobby' || scr === 'tally' || scr === 'end' ? '' : 'wide'; app.innerHTML = h;
  if (k !== shown) { shown = k; scrollTo(0, 0); $('h1', app)?.focus({ preventScroll: true }); } else if (f) document.getElementById(f)?.focus({ preventScroll: true });
}
setInterval(() => {
  if (!V?.g?.endsAt) return;
  const t = left(), g = V.g;
  for (const e of document.querySelectorAll('[data-sec]')) if (e.textContent !== String(t)) { e.textContent = t; e.classList.toggle('hot', t <= 5); }
  if (t || timedOut === g.endsAt) return;
  timedOut = g.endsAt; // 时间到：选了没点确认的票、写了没交的猜词，替他交上去
  if (V.phase === 'vote' && g.my?.canVote && sel) A.vote();
  if (V.phase === 'out' && g.my?.guess) { const i = $('#guess'), v = i?.value.trim(); i?.blur(); if (v) send({ t: 'guess', text: v }); }
  if (V.phase === 'speak' && g.order[g.turn] === V.me) try { navigator.vibrate?.([120, 80, 120]); } catch {}
}, 200);

/* ---------- 操作 ---------- */
const readName = () => { const v = ($('#name')?.value ?? '').trim(); if (!v) { solo = false; homeErr = '先写个名字'; render(true); $('#name').focus(); return ''; } L.name = v; keep(); return v; };
const api = async (u, o) => { const r = await fetch(u, o), j = await r.json(); if (!r.ok) throw new Error(j.error || '服务器没反应'); return j; };
async function enter(get) {
  const name = readName(); if (!name || busy) return;
  busy = true; homeErr = ''; const typed = $('#rcode')?.value; render(true); if (typed) $('#rcode').value = typed;
  try { const code = await get(); tries = 0; connect(code, name); }
  catch (e) { busy = false; homeErr = e instanceof TypeError ? '连不上，检查一下网络' : e.message; render(true); if (typed && $('#rcode')) $('#rcode').value = typed; }
}
const joinCode = async code => { if (!/^\d{4}$/.test(code)) throw new Error('房间码是 4 位数字'); if (!(await api('/api/room/' + code)).exists) throw new Error(`没有 ${code} 这个房间，核对一下`); return code; };
const put = async el => { try { await navigator.clipboard.writeText(link()); el.textContent = '已复制'; } catch { toast(link(), 6000); } html = ''; };
const A = {
  home() { if (V && (V.phase === 'lobby' || V.phase === 'end')) scrollTo(0, 0); },
  rules() { $('#dlg').showModal(); $('#dlg').scrollTop = 0; }, close(v, k, el) { el.closest('dialog').close(); },
  invite() { $('#invb').innerHTML = invite(); $('#inv').showModal(); },
  number() { $('#numb').innerHTML = numbers(); $('#num').showModal(); },
  takeno(v) { $('#num').close(); if (+v !== myNo(V)) { asked = +v; send({ t: 'no', v: +v }); } },
  nocode() { history.replaceState(null, '', location.pathname); homeErr = ''; render(true); },
  solo() { solo = true; A.create(); },
  create() { enter(async () => (await api('/api/new', { method: 'POST' })).code); },
  async share(v, k, el) { if (navigator.share) { try { await navigator.share({ title: '谁是卧底', text: `谁是卧底，房间码 ${V.code}`, url: link() }); } catch (e) { if (e.name !== 'AbortError') put(el); } } else put(el); },
  copy(v, k, el) { put(el); },
  cfg(v, k) { send({ t: 'cfg', k, v: v === 'true' ? true : v === 'false' ? false : +v }); },
  kick(v) { if (arm === +v) { arm = null; send({ t: 'kick', id: +v }); } else { arm = +v; render(); } },
  leave() { if (arm === 'me') { send({ t: 'leave' }); } else { arm = 'me'; render(); } },
  again() { again = !again; render(); }, pick(v) { sel = +v; render(); }, revote() { revote = true; sel = null; render(); },
  vote() { if (sel) { send({ t: 'vote', id: sel }); revote = false; sel = null; } }, next() { send({ t: 'next', turn: V.g.turn }); },
};
// 画面刚自动换掉的 0.4 秒里不收点击，免得手指正好落在新按钮上
addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (!b || b.disabled || !b.dataset.a) return; if (Date.now() - autoAt < 400) return; const a = b.dataset.a; A[a] ? A[a](b.dataset.v, b.dataset.k, b) : send({ t: a }); });
addEventListener('submit', e => {
  e.preventDefault();
  if (e.target.id === 'jf') enter(() => joinCode(hashCode() || $('#rcode').value.trim()));
  if (e.target.id === 'gf') { const t = $('#guess').value.trim(); if (t) { $('#guess').blur(); send({ t: 'guess', text: t }); } }
});
addEventListener('change', e => { if (e.target.id === 'custom') { L.custom = e.target.value; keep(); send({ t: 'cfg', k: 'custom', v: pairs() }); } });
addEventListener('focusout', () => setTimeout(() => dirty && render(), 60));
document.addEventListener('toggle', e => { if (e.target.id === 'cd') openCustom = e.target.open; }, true);

/* 按住揭盖，松手盖上 */
let wipe = 0;
const lift = () => {
  const b = $('.lb'); if (!b || b.classList.contains('up') || !V?.g?.my) return; clearTimeout(wipe);
  const w = V.g.my.word, t = w || '白板', el = $('#word');
  el.textContent = t; el.style.setProperty('--fs', Math.min(19, 54 / Math.max(2, [...t].reduce((s, c) => s + (c.charCodeAt(0) < 256 ? .6 : 1), 0))));
  $('#wnote').textContent = w ? '' : '你没有词，听别人怎么说'; b.classList.add('up');
};
function drop() {
  const b = $('.lb.up'); if (!b) return; b.classList.remove('up'); peeked = true;
  const n = $('[data-next]'); if (n) n.disabled = false;
  wipe = setTimeout(() => { const w = $('#word'); if (w && !$('.lb.up')) { w.textContent = ''; $('#wnote').textContent = ''; } html = ''; if (dirty) render(); }, 260);
}
addEventListener('pointerdown', e => { const h = e.target.closest?.('[data-hold]'); if (h && e.button === 0) { try { h.setPointerCapture(e.pointerId); } catch {} lift(); } });
for (const t of ['pointerup', 'pointercancel', 'blur']) addEventListener(t, drop);
addEventListener('keydown', e => { if ((e.key === ' ' || e.key === 'Enter') && e.target.closest?.('[data-hold]')) { e.preventDefault(); lift(); } });
addEventListener('keyup', e => { if (e.key === ' ' || e.key === 'Enter') drop(); });
addEventListener('contextmenu', e => { if (e.target.closest('[data-hold]')) e.preventDefault(); });
addEventListener('hashchange', () => { const c = hashCode(); if (c && c !== V?.code) { if (V) { want = ''; ws?.close(); V = null; } render(true); } });

/* 启动：这台手机本来就在这个房间里，直接回去 */
if (L.code && (!hashCode() || hashCode() === L.code)) connect(L.code);
render(true);
}

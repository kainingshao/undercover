// 用随机操作模拟 4000 局：真人有时操作、有时发呆，检查不会卡死，也不会提前泄露词和身份
import { newRoom, join, act, view, plan, botStep, MAX_PLAYERS } from '../src/game.js';
const R=a=>a[Math.floor(Math.random()*a.length)]; const stat={}; let steps=0;
for(let k=0;k<4000;k++){
  const s=newRoom('1234'), H=1+k%4, me=[...Array(H).keys()].map(i=>join(s,'t'.repeat(16)+i,'人'+i)), on=new Set(me.map(p=>p.id)); let now=1e6;
  act(s,me[0],{t:'cfg',k:'bots',v:k%14},on); if(k%3===0) act(s,me[0],{t:'cfg',k:'bl',v:2},on);
  if(s.players.length>MAX_PLAYERS) throw 'too many';
  if(k%2 && s.players.length>=3) act(s,me[0],{t:'start'},on); else act(s,me[0],{t:'try'},on);
  if(k%5===0) s.cfg.timer=0; plan(s,now); let n=0;
  while(s.phase!=='end'){
    if(++n>6000) throw new Error('stuck '+s.phase+JSON.stringify(s.g)); steps++;
    for(const p of me){const v=JSON.stringify(view(s,p,on,now)); if(!s.g.win){const x=s.g.seats.find(x=>x.id===p.id); const other=x.role===1?s.g.civ:s.g.uw; if(JSON.parse(v).g.words||JSON.parse(v).g.seats.some(q=>q.role!==null&&q.alive))throw 'leak'; if(x.role!==1&&s.phase!=='out'&&!s.g.guess&&JSON.parse(v).g.my.word===other)throw 'leak2'}}
    if(s.g.endsAt&&s.g.endsAt<now-1)throw 'deadline passed'; if(s.cfg.timer&&!s.botAt)throw 'no next step in '+s.phase; const idle=k%7===0?.9:.4;
    if(s.botAt&&(s.botDo==='bot'||Math.random()<idle)){now=s.botAt;botStep(s,on,now);plan(s,now);continue}
    const g=s.g; let did=false;
    for(const p of me){const x=g.seats.find(x=>x.id===p.id);
      if(s.phase==='peek'&&!x.ready){act(s,p,{t:'ready'},on,now);did=true;break}
      if(s.phase==='speak'&&g.order[g.turn]===p.id){act(s,p,{t:'next',turn:g.turn},on,now);did=true;break}
      const v=view(s,p,on,now).g;
      if(s.phase==='vote'&&v.my.canVote&&v.my.vote==null){act(s,p,{t:'vote',id:R(v.targets.filter(i=>i!==p.id))},on,now);did=true;break}
      if(s.phase==='out'&&v.my.guess){act(s,p,{t:'guess',text:'x'},on,now);did=true;break}}
    if(!did){ if(s.phase==='tally')act(s,me[0],{t:'after'},on,now); else if(s.phase==='out')act(s,me[0],{t:'day'},on,now); else throw new Error('nobody can act in '+s.phase)}
    plan(s,now);
  }
  stat[s.g.win+(s.g.guess?.ok?'(猜中)':'')]=(stat[s.g.win+(s.g.guess?.ok?'(猜中)':'')]||0)+1;
}
console.log('4000 games finished,',steps,'steps',stat);
const s=newRoom('1'),a=join(s,'a'.repeat(16),'甲'),on=new Set([a.id]); act(s,a,{t:'cfg',k:'bots',v:99},on); console.log('full room',s.players.length,s.players.map(p=>p.name).join(' ')); join(s,'b'.repeat(16),'乙'); console.log('human joins full room:',s.players.length,'bots',s.players.filter(p=>p.bot).length);
act(s,a,{t:'leave'},on); console.log('host after leave is human:',s.players.find(p=>p.id===s.host).name);

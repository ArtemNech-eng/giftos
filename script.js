const original = [[300,2,600],[400,4,1600],[900,8,7200],[2400,16,38400],[4800,32,153600],[9600,64,614400],[19200,128,2457600],[38400,256,9830400],[76800,512,39321600],[153600,1024,157286400],[307200,2048,629145600],[614400,4096,2516582400]];
const scaledEntries = [35000,46667,105000,280000,560000,1120000,2240000,4480000,8960000,17920000,35840000,71680000];
const matrices = [original,scaledEntries.map((entry,i)=>[entry,2**(i+1),entry*2**(i+1)])];
const chestImages=['starter','02','03','04','05','advanced','07','08','09','10','11','legendary'];
const chestFor=i=>`assets/chest-${chestImages[i]}.webp?v=2`;
const fmt=n=>new Intl.NumberFormat('ru-RU').format(n)+' ₽';
const fresh=()=>({people:[{id:0,parent:null,name:'Вы',balance:0,active:1,paid:[]}],log:[],next:1});
const STORAGE_KEY='matrix-demo-v1';
// Never replace data that could not be read or validated. The original remains recoverable.
let storageBlocked=false, unreadableRaw=null, storageSnapshot=null, storageConflict=false;
function validateLocalMatrices(saved){
  if(!Array.isArray(saved)||saved.length!==2)throw Error('invalid state');
  for(const s of saved){
   if(!s||typeof s!=='object'||!Array.isArray(s.people)||s.people.length<1||s.people.length>200||!Array.isArray(s.log)||!s.log.every(x=>typeof x==='string')||!Number.isSafeInteger(s.next))throw Error('invalid state');
   const ids=new Set(),children=new Map();
   const activationFlags=value=>Array.isArray(value)&&value.length<=12&&value.every(flag=>flag===null||typeof flag==='boolean');
   for(const p of s.people){
    if(!p||typeof p!=='object'||!Number.isSafeInteger(p.id)||p.id<0||ids.has(p.id)||typeof p.name!=='string'||!Number.isSafeInteger(p.balance)||p.balance<0||!Number.isInteger(p.active)||p.active<0||p.active>12||!activationFlags(p.paid)||(p.released!==undefined&&!activationFlags(p.released)))throw Error('invalid participant');
    if(p.id===0 ? p.parent!==null : !ids.has(p.parent))throw Error('invalid parent');
    if(p.parent!==null){const count=(children.get(p.parent)||0)+1;if(count>2)throw Error('too many children');children.set(p.parent,count)}
    if(p.journal!==undefined&&(!Array.isArray(p.journal)||!p.journal.every(e=>e&&typeof e==='object'&&typeof e.time==='string'&&typeof e.kind==='string'&&typeof e.description==='string'&&Number.isSafeInteger(e.amount)&&Number.isSafeInteger(e.balance)&&e.balance>=0)))throw Error('invalid journal');
    ids.add(p.id);
   }
   if(s.people[0].id!==0 || s.next<=Math.max(...ids))throw Error('invalid root');
  }
 return saved;
}
function loadStates(){
 let raw=null;
 try {
  raw=localStorage.getItem(STORAGE_KEY); storageSnapshot=raw; if(raw===null)return [fresh(),fresh()];
  const saved=JSON.parse(raw);
  validateLocalMatrices(saved);
  return saved;
 }catch{storageBlocked=true;unreadableRaw=raw;return [fresh(),fresh()]}
}
const states=loadStates(); let matrix=0,selected=0,parentId=0,viewId=0,slotPage=0,chosenSlot=null;
let collapsed=new Set(),treeQuery="",journalFilter="all",overviewLevelFilter="all",latestMilestone=null,latestActionTrace=null,rewardChainIds=new Set(),chronologyFilter="all",actionReplayIndex=0;
function saveStates(){
 const warning=document.querySelector('#storage-warning'),message=document.querySelector('#storage-warning-message'),recovery=document.querySelector('#storage-recover');
 if(storageConflict){
  warning.hidden=false;recovery.hidden=true;
  message.textContent='Данные матриц изменились в другой вкладке. Эта вкладка больше не сохраняет изменения, чтобы не перезаписать их. При необходимости скачайте копию текущего состояния, затем обновите страницу.';
  document.querySelector('#save-status').textContent='Сохранение остановлено: данные изменились в другой вкладке';return;
 }
 if(storageBlocked){
  warning.hidden=false;recovery.hidden=unreadableRaw===null;
  message.textContent=unreadableRaw===null?'Не удалось прочитать данные браузера. Изменения в симуляции не сохраняются. Проверьте доступ к хранилищу и обновите страницу.':'Сохранённые данные не удалось прочитать. Оригинал не перезаписан; показана временная пустая симуляция. Скачайте исходные данные для восстановления. Изменения не сохраняются.';
  document.querySelector('#save-status').textContent='Временные данные не сохраняются';return;
 }
 try{
  if(localStorage.getItem(STORAGE_KEY)!==storageSnapshot){storageConflict=true;saveStates();return}
  const serialized=JSON.stringify(states);localStorage.setItem(STORAGE_KEY,serialized);storageSnapshot=serialized;
  document.querySelector('#save-status').textContent='Сохранено в этом браузере';warning.hidden=true;
 }
 catch{warning.hidden=false;recovery.hidden=true;message.textContent='Не удалось сохранить изменения в браузере. Скачайте копию матриц до перезагрузки страницы.';document.querySelector('#save-status').textContent='Не удалось сохранить: данные исчезнут при перезагрузке';}
}
if(typeof window!=='undefined')window.addEventListener('storage',e=>{
 if(!storageBlocked&&!storageConflict&&(e.key===STORAGE_KEY||e.key===null)&&e.newValue!==storageSnapshot){storageConflict=true;saveStates()}
});
const list=document.querySelector('#level-list');
const state=()=>states[matrix], data=()=>matrices[matrix];
function ancestor(person,steps){let p=person; for(let i=0;i<steps;i++){if(p.parent===null)return null;p=state().people.find(x=>x.id===p.parent)}return p}
function record(text){state().log.unshift(text); state().log=state().log.slice(0,100)}
let actionEventCollector=null;
function journal(person,kind,description,amount){
 person.journal ||= [];
 const event={time:new Date().toISOString(),kind,description,amount,balance:person.balance};person.journal.unshift(event);
 if(actionEventCollector)actionEventCollector.push({personId:person.id,personName:person.name,...event});
}
function escapeHtml(value){return String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}

// An activation belongs to the ancestor at exactly the same depth. If that ancestor
// has not opened the level yet, the reward remains pending until it opens.
function activate(person,level){
 person.active=Math.max(person.active,level+1);
 journal(person,'activation',`Активирован уровень ${level+1}`,0);
 const owner=ancestor(person,level+1);
 if(!owner){journal(person,'info',`Получатель вознаграждения за уровень ${level+1} за пределами сети`,0);record(`${person.name}: уровень ${level+1} активирован; владельца слота в демонстрационной сети нет.`);return}
 person.paid[level]=true;
 if(owner.active>level){person.released ||= []; person.released[level]=true; owner.balance+=data()[level][0];journal(owner,'credit',`${person.name} активировал уровень ${level+1}`,data()[level][0]);record(`${person.name} активировал уровень ${level+1}: ${owner.name} +${fmt(data()[level][0])}.`); advance(owner)}
 else {journal(owner,'pending',`${person.name} активировал уровень ${level+1}; ожидает открытия`,data()[level][0]);record(`${person.name} активировал уровень ${level+1}: начисление для «${owner.name}» ожидает открытия уровня.`)}
}
function advance(person){
 while(person.active<data().length && person.balance>=data()[person.active][0]){
  const level=person.active; person.balance-=data()[level][0];
  journal(person,'debit',`Автоматическое открытие уровня ${level+1}`,-data()[level][0]);
  record(`${person.name}: автоматически открыт уровень ${level+1}, списано ${fmt(data()[level][0])}.`);
  activate(person,level);
  // Release activations that occurred before the owner opened this level.
  for(const p of state().people){if(p.paid[level] && !p.released?.[level] && ancestor(p,level+1)?.id===person.id){
   p.released ||= [];p.released[level]=true;person.balance+=data()[level][0];journal(person,'credit',`Зачислено ожидающее вознаграждение от ${p.name}, уровень ${level+1}`,data()[level][0]);record(`${person.name}: зачислено ожидающее вознаграждение ${fmt(data()[level][0])} от «${p.name}».`);
  }}
 }
}
function addPerson(){
 const parent=state().people.find(p=>p.id===parentId);
 if(!parent || state().people.filter(p=>p.parent===parent.id).length>=2)return;
 if(state().people.length>=200){alert('В демоверсии можно добавить не более 200 участников в одну матрицу.');return}
 const viewed=state().people.find(p=>p.id===viewId)||state().people[0],previousActive=viewed.active,previousJournalLength=(viewed.journal||[]).length;latestMilestone=null;latestActionTrace=null;chronologyFilter="all";actionReplayIndex=0;document.querySelector('#action-chronology-filter').value='all';
 const journalLengths=new Map(state().people.map(p=>[p.id,(p.journal||[]).length]));
 const person={id:state().next++,parent:parent.id,name:`Партнёр ${state().next-1}`,balance:0,active:0,paid:[],released:[]};
 state().people.push(person);
 // Initial activation is simulated externally, not deducted from the new participant.
 const operationEvents=[];actionEventCollector=operationEvents;try{activate(person,0)}finally{actionEventCollector=null}
 const newEvents=(viewed.journal||[]).slice(0,(viewed.journal||[]).length-previousJournalLength).reverse();
 const affected=state().people.map(p=>({id:p.id,name:p.name,events:(p.journal||[]).slice(0,(p.journal||[]).length-(journalLengths.get(p.id)||0)).reverse()})).filter(p=>p.events.length);
 latestActionTrace={matrix,personId:viewed.id,source:person.name,inviter:parent.name,sourceId:person.id,inviterId:parent.id,firstLevelState:rewardPathState(person,0),firstLevelAmount:data()[0][0],events:newEvents,affected,chronology:operationEvents};
 if(viewed.active>previousActive)latestMilestone={matrix,personId:viewed.id,from:previousActive,to:viewed.active,balance:viewed.balance};
 render();
}
// Summarise only descendants of the selected participant, by exact generation.
function overviewLevelProgress(people,rootId,rows){
 const byId=new Map(people.map(person=>[person.id,person]));
 const result=rows.map(()=>({occupied:0,activated:0,pending:0}));
 for(const person of people){
  let current=person,depth=0;
  while(current&&current.parent!==null&&depth<rows.length){
   current=byId.get(current.parent);depth++;
   if(current?.id===rootId){
    const item=result[depth-1];item.occupied++;
    if(person.active>=depth)item.activated++;
    if(person.paid[depth-1]&&!person.released?.[depth-1])item.pending+=rows[depth-1][0];
    break;
   }
  }
 }
 return result;
}
// The path uses only the selected slot's recorded state, not inferred transaction history.
function rewardPathState(person,level){
 if(!person)return 'empty';
 if(person.active<=level)return 'not_active';
 if(person.paid[level]&&person.released?.[level])return 'credited';
 if(person.paid[level]&&!person.released?.[level])return 'pending';
 return 'unknown';
}
// Show the actual invitation chain, without implying payments to intermediaries.
function rewardInvitationChain(people,person,owner,level){
 if(!person||!owner||!Number.isInteger(level)||level<0)return [];
 const byId=new Map(people.map(item=>[item.id,item])),chain=[person];let current=person;
 for(let step=0;step<=level;step++){current=byId.get(current.parent);if(!current)return [];chain.push(current)}
 return current.id===owner.id?chain.reverse():[];
}
function renderRewardPath(person,owner,level,entry,people){
 const section=document.querySelector('#reward-path'),steps=document.querySelector('#reward-path-steps'),note=document.querySelector('#reward-path-note'),chainBox=document.querySelector('#reward-path-chain'),chainList=document.querySelector('#reward-path-chain-list');
 if(!person){section.hidden=true;steps.replaceChildren();note.textContent='';chainBox.hidden=true;chainList.replaceChildren();rewardChainIds.clear();return}
 section.hidden=false;const status=rewardPathState(person,level);
 const activation=status==='not_active'?'Уровень ещё не активирован':`Уровень ${level+1} активирован`;
 const outcome={not_active:'Начисления пока нет',pending:'Ожидает открытия уровня',credited:'Зачислено владельцу',unknown:'Состояние начисления неизвестно'}[status];
 const amount=status==='pending'||status==='credited'?fmt(entry):'—';
 steps.innerHTML=`<div class="reward-path-step"><span class="reward-path-number">01</span><small>УЧАСТНИК СЛОТА</small><strong>${escapeHtml(person.name)}</strong><p>${activation}</p></div><div class="reward-path-step"><span class="reward-path-number">02</span><small>ВЛАДЕЛЕЦ СЛОТА</small><strong>${escapeHtml(owner.name)}</strong><p>Поколение ${level+1} · сундук ${String(level+1).padStart(2,'0')}</p></div><div class="reward-path-step ${status==='credited'?'is-credited':status==='pending'?'is-pending':''}"><span class="reward-path-number">03</span><small>СОСТОЯНИЕ</small><strong>${amount}</strong><p>${outcome}</p></div>`;
 const chain=rewardInvitationChain(people,person,owner,level);chainBox.hidden=chain.length<2;rewardChainIds=new Set(chain.map(item=>item.id));
 chainList.innerHTML=chain.map((item,index)=>`<li class="${index===0?'is-owner':index===chain.length-1?'is-source':''}"><button type="button" data-reward-chain-person="${item.id}" aria-label="Открыть участника ${escapeHtml(item.name)} в дереве"><span class="reward-chain-dot" aria-hidden="true">${index===0?'✦':index===chain.length-1?'◆':'•'}</span><span><strong>${escapeHtml(item.name)}</strong><small>${index===0?'Владелец слота':index===chain.length-1?'Участник слота':`Приглашение · поколение ${index}`} · открыть ↗</small></span></button></li>`).join('');
 note.textContent=status==='credited'?'Виртуальное зачисление могло быть использовано для автоматического открытия следующего сундука; текущий баланс может отличаться.':status==='pending'?'Это виртуальное ожидание отдельно от доступного баланса. Зачисление произойдёт после открытия соответствующего уровня.':status==='unknown'?'Для этого события нет достаточно данных о начислении. История не восстанавливается предположительно.':'Вознаграждение появится только после активации соответствующего уровня участником. Всё происходит в симуляции.';
}
const actionEventLabels={credit:'Зачислено',debit:'Автоматическое открытие',pending:'Ожидает',activation:'Активация',info:'Информация'};
function renderActionEvents(events){
 return events.map(event=>`<li><span class="trace-marker" aria-hidden="true">✦</span><span><strong>${escapeHtml(actionEventLabels[event.kind]||'Событие')}</strong><small>${escapeHtml(event.description)}</small></span><span class="trace-value">${event.amount?`${event.kind==='pending'?'':event.amount>0?'+':'−'}${fmt(Math.abs(event.amount))}`:'—'}<small>Баланс: ${fmt(event.balance)}</small></span></li>`).join('');
}
function renderActionReplay(trace){
 const events=trace?.chronology||[],event=events[actionReplayIndex],count=document.querySelector('#action-replay-count');
 count.textContent=event?`${actionReplayIndex+1} / ${events.length}`:'Нет событий';
 document.querySelector('#action-replay-prev').disabled=!event||actionReplayIndex===0;
 document.querySelector('#action-replay-next').disabled=!event||actionReplayIndex>=events.length-1;
 document.querySelector('#action-replay-kind').textContent=event?(actionEventLabels[event.kind]||'Событие'):'';
 document.querySelector('#action-replay-person').textContent=event?.personName||'';
 document.querySelector('#action-replay-description').textContent=event?.description||'';
 document.querySelector('#action-replay-amount').textContent=event?.amount?`${event.kind==='pending'?'':event.amount>0?'+':'−'}${fmt(Math.abs(event.amount))}`:'—';
 document.querySelector('#action-replay-balance').textContent=event?`Баланс в этот момент: ${fmt(event.balance)}${event.kind==='pending'?' · ожидание отдельно':''}`:'';
}
function filterActionChronology(events,kind){
 return events.map((event,index)=>({event,number:index+1})).filter(item=>kind==='all'||item.event.kind===kind);
}
function renderActionChronology(trace){
 const list=document.querySelector('#action-chronology-list'),count=document.querySelector('#action-chronology-count');
 if(!trace){list.replaceChildren();count.textContent='';return}
 const entries=filterActionChronology(trace.chronology,chronologyFilter);count.textContent=`Показано ${entries.length} из ${trace.chronology.length}. Номера сохраняют общий порядок операции.`;
 list.innerHTML=entries.map(({event,number})=>`<li class="${number-1===actionReplayIndex?'is-current':''}"><span class="chronology-number">${number}</span><div><strong>${escapeHtml(event.personName)} · ${escapeHtml(actionEventLabels[event.kind]||'Событие')}</strong><small>${escapeHtml(event.description)}</small></div><span class="trace-value">${event.amount?`${event.kind==='pending'?'':event.amount>0?'+':'−'}${fmt(Math.abs(event.amount))}`:'—'}<small>Баланс: ${fmt(event.balance)}</small></span></li>`).join('')||'<li class="trace-empty">Таких событий в этой операции нет.</li>';
}
function actionTraceForParticipant(trace,currentMatrix,personId){
 if(!trace||trace.matrix!==currentMatrix)return null;
 const affected=trace.affected.find(item=>item.id===personId);
 if(!affected&&trace.personId!==personId)return null;
 return affected?.events||[];
}
function render(){
 const people=state().people, root=people.find(p=>p.id===viewId) || people[0], rows=data();
 const trace=document.querySelector('#action-trace'),traceList=document.querySelector('#action-trace-list'),traceData=latestActionTrace,personEvents=actionTraceForParticipant(traceData,matrix,root.id);trace.hidden=personEvents===null;
 if(!trace.hidden){document.querySelector('#action-trace-context').textContent=`Добавлен ${traceData.source}. Пригласил: ${traceData.inviter}. Просмотр: ${root.name}.`;document.querySelector('#action-route-source').textContent=traceData.source;document.querySelector('#action-route-owner').textContent=traceData.inviter;const routeLabels={credited:`Зачислено ${fmt(traceData.firstLevelAmount)}`,pending:`Ожидает ${fmt(traceData.firstLevelAmount)}`,not_active:'Уровень не активирован',unknown:'Состояние неизвестно'};document.querySelector('#action-route-result').textContent=routeLabels[traceData.firstLevelState]||'Состояние неизвестно';renderActionReplay(traceData);renderActionChronology(traceData);document.querySelector('#action-impact-count').textContent=`(${traceData.affected.length})`;document.querySelector('#action-impact-list').innerHTML=traceData.affected.map(person=>`<li><details><summary><strong>${escapeHtml(person.name)}</strong><small>${escapeHtml([...new Set(person.events.map(event=>actionEventLabels[event.kind]||'Событие'))].join(' · '))}</small></summary><ol>${renderActionEvents(person.events)}</ol><button type="button" data-action-impact-person="${person.id}">Открыть в дереве ↗</button></details></li>`).join('');traceList.innerHTML=renderActionEvents(personEvents)||'<li class="trace-empty">У выбранного участника в этой операции нет записанных событий. Начисление определяется владельцем соответствующего слота.</li>'}else{trace.open=false;document.querySelector('#action-chronology').open=false;renderActionReplay(null);renderActionChronology(null);document.querySelector('#action-impact').open=false;document.querySelector('#action-impact-list').replaceChildren();document.querySelector('#action-impact-count').textContent='';traceList.replaceChildren();document.querySelector('#action-trace-context').textContent='';for(const selector of ['#action-route-source','#action-route-owner','#action-route-result'])document.querySelector(selector).textContent=''}
 const journeyNext=rows[root.active],journeyTarget=Math.min(root.active,rows.length-1);
 const milestone=document.querySelector('#milestone-notice'),m=latestMilestone;milestone.hidden=!m||m.matrix!==matrix||m.personId!==root.id;
 if(!milestone.hidden){document.querySelector('#milestone-title').textContent=m.to===m.from+1?`Открыт сундук ${String(m.to).padStart(2,'0')}`:`Открыты сундуки ${m.from+1}–${m.to}`;document.querySelector('#milestone-description').textContent=`${root.name}: уровень открылся автоматически в симуляции. Остаток после операции: ${fmt(m.balance)}. Реальных платежей и выплат нет.`}
 document.querySelector('#journey-person').textContent=root.name;
 document.querySelector('#journey-levels').textContent=`${root.active} из ${rows.length} сундуков открыто`;
 document.querySelector('#journey-chest').src=chestFor(journeyTarget);
 document.querySelector('#journey-art-label').textContent=journeyNext?'СЛЕДУЮЩАЯ ГЛАВА':'ПУТЬ ПРОЙДЕН';
 document.querySelector('#journey-next').textContent=journeyNext?`Впереди сундук ${String(root.active+1).padStart(2,'0')}`:'Все сундуки открыты';
 document.querySelector('#journey-path-note').textContent=journeyNext?'Откроется автоматически при достаточном балансе':'Все 12 уровней пройдены';
 document.querySelector('#journey-funding-label').textContent=journeyNext?'Виртуальный баланс для открытия':'Все уровни открыты';
 document.querySelector('#journey-funding-value').textContent=journeyNext?`${fmt(root.balance)} из ${fmt(journeyNext[0])}`:'';
 document.querySelector('#journey-funding-fill').style.width=journeyNext?`${Math.min(100,Math.max(0,root.balance/journeyNext[0]*100))}%`:'100%';
 document.querySelector('#journey-open').textContent=journeyNext?'Исследовать следующий сундук ↗':'Посмотреть последний сундук ↗';
 document.querySelector('#journey-steps').innerHTML=rows.map((_,i)=>`<button type="button" class="journey-step ${i<root.active?'is-done':i===root.active?'is-next':''}" data-journey-step="${i}" aria-label="Сундук ${i+1}, ${i<root.active?'открыт':i===root.active?'следующий, закрыт':'закрыт'}"><span>${i<root.active?'✓':String(i+1).padStart(2,'0')}</span></button>`).join('');
 document.querySelector('#view-name').textContent=root.name;
 document.querySelector('#partner-name').textContent=root.name;
 const inviter=root.parent===null?null:people.find(p=>p.id===root.parent);
 document.querySelector('#partner-parent').textContent=inviter?`Пригласил: ${inviter.name}`:'Ваша точка просмотра';
 document.querySelector('#partner-balance').textContent=fmt(root.balance);
 document.querySelector('#partner-levels').textContent=`${root.active} / 12`;
 const directPeople=people.filter(p=>p.parent===root.id);
 document.querySelector('#direct-count').textContent=`${directPeople.length} из 2`;
 document.querySelector('#direct-people').innerHTML=Array.from({length:2},(_,i)=>{
  const p=directPeople[i];
  return p?`<button type="button" class="direct-card occupied" data-direct-id="${p.id}"><span class="direct-card-number">0${i+1}</span><span class="direct-avatar">◎</span><span class="direct-info"><strong>${escapeHtml(p.name)}</strong><small>Уровень ${p.active} · виртуальный баланс ${fmt(p.balance)}</small></span><span class="direct-arrow">↗</span></button>`:`<button type="button" class="direct-card available" data-direct-free="true"><span class="direct-card-number">0${i+1}</span><span class="direct-avatar">+</span><span class="direct-info"><strong>Свободное место</strong><small>Добавить виртуального участника</small></span><span class="direct-arrow">↗</span></button>`;
 }).join('');
 list.innerHTML=rows.map(([entry,slots],i)=>{
  const count=people.filter(p=>p.active>i && ancestor(p,i+1)?.id===root.id).length;
  const isOpen=i<root.active, complete=isOpen && count===slots;
  const label=!isOpen?'Закрыт':complete?'Заполнен':'Открыт · заполняется';
  return `<button class="level ${i===selected?'selected':''} ${!isOpen?'locked':''}" data-index="${i}" aria-pressed="${i===selected}"><span class="chest-thumb"><img src="${chestFor(i)}" alt="" loading="lazy"><span>${String(i+1).padStart(2,'0')}</span></span><span class="level-name"><strong>Сундук ${String(i+1).padStart(2,'0')}</strong><small class="level-status ${complete?'complete':isOpen?'open':'closed'}">${label}</small><span class="level-track"><span style="width:${count/slots*100}%"></span></span></span><span class="level-price"><strong>${fmt(entry)}</strong><small>${count} из ${slots} слотов</small></span><span class="level-arrow">↗</span></button>`;
 }).join('');
 const [entry,total,result]=rows[selected];
 const descendants=people.filter(p=>ancestor(p,selected+1)?.id===root.id);
 const activated=descendants.filter(p=>p.active>selected);
 const pendingByLevel=rows.map((row,level)=>people.filter(p=>p.paid[level] && !p.released?.[level] && ancestor(p,level+1)?.id===root.id).length*row[0]);
 const pendingTotal=pendingByLevel.reduce((sum,n)=>sum+n,0);
 // Pending rewards are attributed to the selected owner at the exact generation.
 const pendingItems=[];
 for(let level=0;level<rows.length;level++) for(const person of people){
  if(person.paid[level]&&!person.released?.[level]&&ancestor(person,level+1)?.id===root.id) pendingItems.push({person,level});
 }
 document.querySelector('#pending-breakdown-list').innerHTML=pendingItems.length?pendingItems.map(({person,level})=>
  `<button type="button" class="pending-breakdown-row" data-pending-person="${person.id}" data-pending-level="${level}"><span><strong>${escapeHtml(person.name)}</strong><small>Сундук ${String(level+1).padStart(2,'0')} · уровень активирован</small></span><span><strong>${fmt(rows[level][0])}</strong><small>Ожидает открытия ↗</small></span></button>`
 ).join(''):'<div class="pending-breakdown-empty">Сейчас ожидающих начислений нет.</div>';
 document.querySelector('#pending-level').textContent=fmt(pendingByLevel[selected]);
 document.querySelector('#dashboard-name').textContent=root.id===0?'вы':root.name;
 document.querySelector('#dash-balance').textContent=fmt(root.balance);
 document.querySelector('#dash-pending').textContent=fmt(pendingTotal);
 document.querySelector('#dash-levels').innerHTML=`${root.active} <em>/ 12</em>`;
 const direct=people.filter(p=>p.parent===root.id).length;
 document.querySelector('#dash-team').textContent=`Прямых партнёров: ${direct} из 2`;
 document.querySelector('#overview-level-name').textContent=root.name;
 const levelOverview=overviewLevelProgress(people,root.id,rows);
 const visibleLevels=levelOverview.map((item,i)=>({item,i})).filter(({item,i})=>overviewLevelFilter==='all'||(overviewLevelFilter==='open'&&i<root.active)||(overviewLevelFilter==='locked'&&i>=root.active)||(overviewLevelFilter==='pending'&&item.pending>0));
 document.querySelector('#overview-level-count').textContent=`Показано: ${visibleLevels.length} из ${rows.length}`;
 document.querySelector('#overview-level-grid').innerHTML=visibleLevels.map(({item,i})=>{
  const slots=rows[i][1],opened=i<root.active,percent=Math.min(100,Math.round(item.activated/slots*100));
  return `<button type="button" class="overview-level-card ${opened?'is-open':'is-locked'}" data-overview-level="${i}" aria-label="Сундук ${i+1}, ${opened?'открыт':'закрыт'}, активировано ${item.activated} из ${slots}"><span class="overview-level-top"><span class="overview-level-icon"><img src="${chestFor(i)}" alt="" loading="lazy"></span><span class="overview-level-heading"><strong>Сундук ${String(i+1).padStart(2,'0')}</strong><small>${opened?'Открыт':'Закрыт'}</small></span><span class="overview-level-arrow" aria-hidden="true">↗</span></span><span class="overview-level-line"><span>Активации</span><strong>${item.activated} / ${slots}</strong></span><span class="overview-level-track"><span style="width:${percent}%"></span></span><span class="overview-level-line"><span>Слотов занято</span><strong>${item.occupied}</strong></span><span class="overview-level-line"><span>Ожидает</span><strong>${fmt(item.pending)}</strong></span></button>`;
 }).join('') || '<div class="overview-level-empty">Подходящих сундуков нет. Выберите другой фильтр.</div>';

 const next=rows[root.active];
 document.querySelector('#next-title').textContent=next?`Открытие уровня ${root.active+1}`:'Все уровни открыты';
 document.querySelector('#next-description').textContent=next?`Стоимость ${fmt(next[0])}. До автоматического открытия не хватает ${fmt(Math.max(0,next[0]-root.balance))}.`:'Все 12 уровней уже открыты.';
 const last=Array.isArray(root.journal)?root.journal[0]:null;
 document.querySelector('#latest-title').textContent=last?last.description:'Пока нет операций';
 const kinds={credit:'Зачисление',debit:'Списание',pending:'Ожидает зачисления',activation:'Активация',info:'Информация'};
 document.querySelector('#latest-description').textContent=last?`${kinds[last.kind]||'Операция'}${last.amount?' · '+(last.amount>0?'+':'−')+fmt(Math.abs(last.amount)):''} · баланс ${fmt(last.balance)}`:'История появится после активации участника';

 if(typeof window!=='undefined' && typeof window.renderLevelProduct==='function')window.renderLevelProduct(matrix,selected,entry);
 if(typeof window!=='undefined' && typeof window.renderAvailableProducts==='function')window.renderAvailableProducts(matrix,root.active);
 document.querySelector('#detail-chest').src=chestFor(selected);
 document.querySelector('#detail-title').textContent='Сундук '+String(selected+1).padStart(2,'0');
 const isOpen=selected<root.active, isComplete=isOpen&&activated.length===total;
 const detailState=document.querySelector('#detail-state');
 detailState.textContent=!isOpen?'Закрыт':isComplete?'Заполнен':'Открыт · заполняется';
 detailState.className='detail-state '+(!isOpen?'closed':isComplete?'complete':'open');
 document.querySelector('#entry').textContent=fmt(entry);document.querySelector('#earnings').textContent=fmt(result);
 document.querySelector('#progress-label').textContent=`${activated.length} / ${total}`;
 document.querySelector('#progress-fill').style.width=(activated.length/total*100)+'%';
 // Stable positions follow the left/right invitation path, including empty branches.
 let generation=[root];
 for(let depth=0;depth<=selected;depth++) generation=generation.flatMap(parent=>{
  const children=parent?people.filter(p=>p.parent===parent.id):[];
  return [children[0]||null,children[1]||null];
 });
 const pageSize=32,pages=Math.ceil(total/pageSize);
 slotPage=Math.min(slotPage,pages-1);
 const start=slotPage*pageSize;
 document.querySelector('#slots').innerHTML=generation.slice(start,start+pageSize).map((p,i)=>{
  const index=start+i, active=p && p.active>selected;
  const status=!p?'Свободен':active?'Активирован':'Ожидает активации';
  return `<button type="button" class="slot ${active?'filled':p?'occupied':''} ${chosenSlot===index?'chosen':''}" data-slot="${index}" aria-pressed="${chosenSlot===index}" aria-label="Слот ${index+1}: ${status}${p?', '+escapeHtml(p.name):''}" title="${status}">${p?(active?'✓':'•'):'+'}<small>${index+1}</small></button>`;
 }).join('');
 document.querySelector('#slot-page').textContent=`${start+1}–${Math.min(start+pageSize,total)} из ${total}`;
 document.querySelector('#slot-prev').disabled=slotPage===0;document.querySelector('#slot-next').disabled=slotPage>=pages-1;
 const slot=chosenSlot===null?undefined:generation[chosenSlot];
 const detail=document.querySelector('#slot-detail');
 const personButton=document.querySelector('#slot-person');personButton.hidden=!slot;
 if(slot)personButton.dataset.person=String(slot.id);
 if(chosenSlot===null) detail.textContent='Выберите слот, чтобы увидеть подробности.';
 else if(!slot) detail.textContent=`Слот ${chosenSlot+1} свободен.`;
 else {
  const active=slot.active>selected, pending=slot.paid[selected]&&!slot.released?.[selected];
  const event=(slot.journal||[]).find(e=>e.kind==='activation' && e.description===`Активирован уровень ${selected+1}`);
  const date=event?new Date(event.time):null;
  const when=date&&!Number.isNaN(date.getTime())?date.toLocaleString('ru-RU'):'дата недоступна';
  const reward=!active?'Вознаграждение ещё не начислено.':pending?`Ожидает открытия уровня: ${fmt(entry)}.`:slot.released?.[selected]?`Зачислено владельцу слота: ${fmt(entry)}.`:'Данные о начислении недоступны.';
  detail.textContent=`Слот ${chosenSlot+1} · ${slot.name} · ${active?'уровень активирован ('+when+')':'ожидает активации'}. ${reward}`;
 }
 renderRewardPath(slot,root,selected,entry,people);
 document.querySelector('#slot-note').textContent=`Участников в поколении: ${descendants.length}. Активировали уровень: ${activated.length}.`;
 document.querySelector('#calculation').textContent=`Сумма при полной активации слотов: ${fmt(entry)} × ${total} = ${fmt(result)}. Это виртуальные начисления, не прибыль.`;
 const select=document.querySelector('#parent-select');
 const candidates=people.filter(p=>people.filter(x=>x.parent===p.id).length<2);
 if(!candidates.some(p=>p.id===parentId))parentId=candidates[0]?.id??0;
 select.innerHTML=candidates.map(p=>`<option value="${p.id}" ${p.id===parentId?'selected':''}>${escapeHtml(p.name)} · уровень ${p.active} · баланс ${fmt(p.balance)}</option>`).join('');
 document.querySelector('#fill').disabled=!candidates.length;
 const matches=people.filter(p=>p.name.toLocaleLowerCase('ru').includes(treeQuery));
 const visible=new Set();
 if(treeQuery) for(const p of matches){let q=p;while(q){visible.add(q.id);q=q.parent===null?null:people.find(x=>x.id===q.parent)}}
 const treeRows=[];
 function buildTree(p,depth){
  if(treeQuery&&!visible.has(p.id))return;
  const children=people.filter(x=>x.parent===p.id);
  const expanded=treeQuery||!collapsed.has(p.id);
  treeRows.push(`<div class="tree-line" style="padding-left:${Math.min(depth,8)*15}px"><button type="button" class="tree-toggle" data-toggle="${p.id}" aria-label="${expanded?'Свернуть':'Развернуть'} ветку ${escapeHtml(p.name)}" aria-expanded="${expanded}" ${children.length&&!treeQuery?'':'disabled'}>${children.length?(expanded?'▾':'▸'):'·'}</button><button type="button" class="tree-row ${p.id===viewId?'current':''}" data-person="${p.id}"><span>${escapeHtml(p.name)}</span><small>ур. ${p.active} · ${fmt(p.balance)}</small></button></div>`);
  if(expanded)children.forEach(child=>buildTree(child,depth+1));
 }
 buildTree(people[0],0);
 document.querySelector('#tree').innerHTML=treeRows.length?treeRows.join(''):'<div class="empty-state"><strong>Участники не найдены</strong><span>Попробуйте изменить поисковый запрос.</span></div>';
 document.querySelector('#tree-count').textContent=treeQuery?`Найдено: ${matches.length}`:`Всего участников: ${people.length}`;
 const allJournalEntries=Array.isArray(root.journal)?root.journal:[];
 const journalEntries=journalFilter==='all'?allJournalEntries:allJournalEntries.filter(e=>e.kind===journalFilter);
 document.querySelector('#journal-count').textContent=`Показано: ${journalEntries.length} из ${allJournalEntries.length}`;
 document.querySelector('#journal-name').textContent=root.name;
 document.querySelector('#journal').innerHTML=journalEntries.length?journalEntries.map(e=>{
  const amount=e.amount===0?'—':(e.amount>0?'+':'−')+fmt(Math.abs(e.amount));
  const label=e.kind==='pending'?'Ожидает':e.kind==='credit'?'Зачислено':e.kind==='debit'?'Списано':e.kind==='activation'?'Активация':'Информация';
  const time=new Date(e.time);const when=Number.isNaN(time.getTime())?'':time.toLocaleString('ru-RU');
  return `<div class="journal-row"><div><strong>${escapeHtml(e.description)}</strong><small>${escapeHtml(when)} · ${label}</small></div><div class="journal-sum ${e.kind==='pending'?'waiting':''}">${escapeHtml(amount)}<small>Баланс: ${escapeHtml(fmt(e.balance))}</small></div></div>`;
 }).join(''):(allJournalEntries.length?'<div class="empty-state"><strong>Таких операций пока нет</strong><span>Выберите другой тип операции.</span></div>':'<div class="empty-state"><strong>Операций пока нет</strong><span>Новые активации и начисления появятся здесь. Записи, совершённые до появления журнала, не восстанавливаются.</span></div>'); 

 saveStates();
}
document.querySelector('#pending-breakdown-list').addEventListener('click',e=>{
 const button=e.target.closest('[data-pending-person]');if(!button)return;
 const people=state().people,root=people.find(p=>p.id===viewId)||people[0];
 const person=people.find(p=>p.id===Number(button.dataset.pendingPerson)),level=Number(button.dataset.pendingLevel);
 if(!person||!Number.isInteger(level)||level<0||level>=data().length||!person.paid[level]||person.released?.[level]||ancestor(person,level+1)?.id!==root.id)return;
 // Convert the invitation path to its stable left/right slot position.
 let current=person,position=0;
 for(let depth=0;depth<=level;depth++){
  const siblings=people.filter(p=>p.parent===current.parent),side=siblings.findIndex(p=>p.id===current.id);
  if(side<0||side>1)return;
  position+=side*2**depth;current=people.find(p=>p.id===current.parent);
 }
 selected=level;chosenSlot=position;slotPage=Math.floor(position/32);render();
 document.querySelector('.section-tabs [data-page=chests]').click();document.querySelector('#slot-detail').scrollIntoView({behavior:'smooth',block:'center'});
});
document.querySelector('#overview-level-filter').addEventListener('change',e=>{overviewLevelFilter=e.target.value;render()});
function openJourneyChest(level){
 if(!Number.isInteger(level)||level<0||level>=data().length)return;
 selected=level;slotPage=0;chosenSlot=null;render();document.querySelector('.section-tabs [data-page=chests]').click();document.querySelector('#detail-title').scrollIntoView({behavior:'smooth',block:'start'});
}
document.querySelector('#journey-open').addEventListener('click',()=>{const person=state().people.find(p=>p.id===viewId)||state().people[0];openJourneyChest(Math.min(person.active,data().length-1))});
document.querySelector('#journey-steps').addEventListener('click',e=>{const button=e.target.closest('[data-journey-step]');if(button)openJourneyChest(Number(button.dataset.journeyStep))});
document.querySelector('#overview-level-grid').addEventListener('click',e=>{
 const button=e.target.closest('[data-overview-level]');if(!button)return;
 const level=Number(button.dataset.overviewLevel);if(!Number.isInteger(level)||level<0||level>=data().length)return;
 selected=level;slotPage=0;chosenSlot=null;render();document.querySelector('.section-tabs [data-page=chests]').click();document.querySelector('#detail-title').scrollIntoView({behavior:'smooth',block:'start'});
});
list.addEventListener('click',e=>{const b=e.target.closest('[data-index]');if(b){selected=Number(b.dataset.index);slotPage=0;chosenSlot=null;render()}});
document.querySelectorAll('.matrix-tab').forEach(tab=>tab.addEventListener('click',()=>{matrix=Number(tab.dataset.matrix);selected=0;parentId=0;viewId=0;slotPage=0;chosenSlot=null;collapsed=new Set();treeQuery='';document.querySelector('#tree-search').value='';document.querySelectorAll('.matrix-tab').forEach(t=>{const active=Number(t.dataset.matrix)===matrix;t.classList.toggle('active',active);t.setAttribute('aria-pressed',String(active))});render()}));
document.querySelector('#direct-people').addEventListener('click',e=>{
 const member=e.target.closest('[data-direct-id]'),free=e.target.closest('[data-direct-free]');
 if(member){viewId=Number(member.dataset.directId);parentId=viewId;selected=0;slotPage=0;chosenSlot=null;render();document.querySelector('.partner-summary').scrollIntoView({behavior:'smooth',block:'start'});return}
 if(free){parentId=viewId;selected=0;slotPage=0;chosenSlot=null;render();document.querySelector('.section-tabs [data-page=chests]').click();const select=document.querySelector('#parent-select');select.scrollIntoView({behavior:'smooth',block:'center'});select.focus({preventScroll:true})}
});
document.querySelector('#tree').addEventListener('click',e=>{const toggle=e.target.closest('[data-toggle]');if(toggle){const id=Number(toggle.dataset.toggle);if(collapsed.has(id))collapsed.delete(id);else collapsed.add(id);render();return}const b=e.target.closest('[data-person]');if(!b)return;viewId=Number(b.dataset.person);parentId=viewId;selected=0;slotPage=0;chosenSlot=null;render()});
document.querySelector('#journal-filter').addEventListener('change',e=>{journalFilter=e.target.value;render()});
document.querySelector('#tree-search').addEventListener('input',e=>{treeQuery=e.target.value.trim().toLocaleLowerCase('ru');render()});
document.querySelector('#tree-expand').addEventListener('click',()=>{collapsed.clear();treeQuery='';document.querySelector('#tree-search').value='';render()});
document.querySelector('#slots').addEventListener('click',e=>{const b=e.target.closest('[data-slot]');if(b){chosenSlot=Number(b.dataset.slot);render()}});
function actionRoutePerson(trace,role,people,currentMatrix,currentViewer){
 if(actionTraceForParticipant(trace,currentMatrix,currentViewer)===null||!['source','owner'].includes(role))return null;
 const id=role==='source'?trace.sourceId:trace.inviterId;return people.find(person=>person.id===id)||null;
}
function actionImpactPerson(trace,id,people,currentMatrix,currentViewer){
 if(actionTraceForParticipant(trace,currentMatrix,currentViewer)===null||!Number.isSafeInteger(id)||!trace.affected.some(item=>item.id===id))return null;
 return people.find(person=>person.id===id)||null;
}
function openLocalParticipant(person){
 viewId=person.id;parentId=viewId;selected=0;slotPage=0;chosenSlot=null;treeQuery='';collapsed.clear();document.querySelector('#tree-search').value='';render();document.querySelector('.section-tabs [data-page=network]').click();document.querySelector('#tree-heading').scrollIntoView({behavior:'smooth',block:'start'});
}
function stepActionReplay(delta){
 const trace=latestActionTrace;if(actionTraceForParticipant(trace,matrix,viewId)===null)return;
 const next=actionReplayIndex+delta;if(next<0||next>=trace.chronology.length)return;actionReplayIndex=next;renderActionReplay(trace);renderActionChronology(trace);
}
document.querySelector('#action-replay-prev').addEventListener('click',()=>stepActionReplay(-1));
document.querySelector('#action-replay-next').addEventListener('click',()=>stepActionReplay(1));
document.querySelector('#action-chronology-filter').addEventListener('change',e=>{chronologyFilter=e.target.value;if(actionTraceForParticipant(latestActionTrace,matrix,viewId)!==null)renderActionChronology(latestActionTrace)});
document.querySelector('#action-trace').addEventListener('click',e=>{
 const impact=e.target.closest('[data-action-impact-person]');if(impact){const person=actionImpactPerson(latestActionTrace,Number(impact.dataset.actionImpactPerson),state().people,matrix,viewId);if(person)openLocalParticipant(person);return}const button=e.target.closest('[data-action-route-person]');if(!button)return;const person=actionRoutePerson(latestActionTrace,button.dataset.actionRoutePerson,state().people,matrix,viewId);if(person)openLocalParticipant(person);
});
document.querySelector('#reward-path-chain-list').addEventListener('click',e=>{
 const button=e.target.closest('[data-reward-chain-person]');if(!button)return;const id=Number(button.dataset.rewardChainPerson);if(!rewardChainIds.has(id))return;
 const person=state().people.find(p=>p.id===id);if(person)openLocalParticipant(person);
});
document.querySelector('#slot-person').addEventListener('click',e=>{const person=state().people.find(p=>p.id===Number(e.currentTarget.dataset.person));if(!person)return;viewId=person.id;parentId=viewId;selected=0;slotPage=0;chosenSlot=null;treeQuery='';collapsed.clear();document.querySelector('#tree-search').value='';render();document.querySelector('.section-tabs [data-page=network]').click();document.querySelector('#tree-heading').scrollIntoView({behavior:'smooth',block:'start'})});
document.querySelector('#slot-prev').addEventListener('click',()=>{if(slotPage>0){slotPage--;chosenSlot=null;render()}});
document.querySelector('#slot-next').addEventListener('click',()=>{if((slotPage+1)*32<data()[selected][1]){slotPage++;chosenSlot=null;render()}});
document.querySelector('#parent-select').addEventListener('change',e=>parentId=Number(e.target.value));
document.querySelector('#fill').addEventListener('click',addPerson);
document.querySelector('#milestone-dismiss').addEventListener('click',()=>{latestMilestone=null;document.querySelector('#milestone-notice').hidden=true});
let localRestoreCandidate=null,localRestoreSequence=0;
function parseLocalBackup(text){
 const doc=JSON.parse(text);
 if(!doc||doc.format!=='giftos-local-matrices'||doc.version!==1)throw Error('invalid backup');
 return validateLocalMatrices(doc.matrices);
}
// Summaries are descriptive only: they do not prove historical correctness.
function localBackupSummary(network,index){
 const byId=new Map(network.people.map(p=>[p.id,p]));
 let balances=0n,pending=0n;
 for(const person of network.people){
  balances+=BigInt(person.balance);
  for(let level=0;level<12;level++){
   if(!person.paid[level]||person.released?.[level])continue;
   let owner=person;
   for(let depth=0;depth<=level&&owner;depth++)owner=byId.get(owner.parent);
   if(owner)pending+=BigInt(matrices[index][level][0]);
  }
 }
 return {people:network.people.length,balances,pending};
}
function formatLocalRestorePreview(current,incoming){
 const lines=['Сравнение текущих данных и копии (все суммы виртуальные):'];
 for(let i=0;i<2;i++){
  const before=localBackupSummary(current[i],i),after=localBackupSummary(incoming[i],i);
  lines.push(`\n«${i===0?'Старт':'Масштаб'}»`);
  lines.push(`Участники, включая корень: ${before.people} → ${after.people}`);
  lines.push(`Сумма доступных балансов: ${fmt(before.balances)} → ${fmt(after.balances)}`);
  lines.push(`Ожидающие начисления: ${fmt(before.pending)} → ${fmt(after.pending)}`);
 }
 lines.push('\nПроверена структура файла, но не достоверность истории или начислений. Копия заменит обе текущие матрицы.');
 return lines.join('\n');
}
function clearLocalRestore(message){
 localRestoreCandidate=null;document.querySelector('#local-restore-confirm').disabled=true;
 document.querySelector('#local-restore-result').textContent=message;
}
document.querySelector('#local-restore-file').addEventListener('change',async e=>{
 const sequence=++localRestoreSequence,file=e.target.files?.[0];e.target.value='';clearLocalRestore('');
 if(!file)return;
 if(file.size>2000000){clearLocalRestore('Файл слишком большой: максимум 2 МБ.');return}
 try{
  const text=await file.text();if(sequence!==localRestoreSequence)return;
  const matrices=parseLocalBackup(text);
  localRestoreCandidate={matrices,current:JSON.stringify(states),snapshot:storageSnapshot};
  document.querySelector('#local-restore-result').textContent=formatLocalRestorePreview(states,matrices);
  document.querySelector('#local-restore-confirm').disabled=false;
 }catch{if(sequence===localRestoreSequence)clearLocalRestore('Не удалось проверить копию. Выберите корректный файл экспорта матриц.')}
});
function confirmLocalRestore(){
 const candidate=localRestoreCandidate;if(!candidate)return;
 if(storageBlocked||storageConflict){clearLocalRestore('Восстановление недоступно: сохранение в этой вкладке остановлено. Исходные данные не изменены.');return}
 if(candidate.current!==JSON.stringify(states)||candidate.snapshot!==storageSnapshot){clearLocalRestore('Текущие данные изменились после проверки. Выберите файл заново.');return}
 if(!confirm('Заменить ОБЕ матрицы в этом браузере данными из копии? Текущие участники, балансы и история обеих матриц будут удалены. Действие нельзя отменить; сначала скачайте текущую копию. Серверные данные и каталог продуктов не изменятся.'))return;
 try{
  if(localStorage.getItem(STORAGE_KEY)!==candidate.snapshot){storageConflict=true;saveStates();clearLocalRestore('Данные изменились в другой вкладке. Восстановление отменено.');return}
  const value=JSON.stringify(candidate.matrices);localStorage.setItem(STORAGE_KEY,value);storageSnapshot=value;
 }catch{clearLocalRestore('Не удалось сохранить копию в браузере. Текущие матрицы не заменены.');return}
 states[0]=candidate.matrices[0];states[1]=candidate.matrices[1];
 selected=0;parentId=0;viewId=0;slotPage=0;chosenSlot=null;collapsed=new Set();treeQuery='';latestMilestone=null;latestActionTrace=null;
 document.querySelector('#tree-search').value='';
 document.querySelector('#local-restore-file').value='';clearLocalRestore('Обе матрицы восстановлены в этом браузере. Серверные данные и каталог не изменены.');render();
}
document.querySelector('#local-restore-confirm').addEventListener('click',confirmLocalRestore);
document.querySelector('#storage-recover').addEventListener('click',()=>{
 if(unreadableRaw===null)return;
 try{
  const blob=new Blob([unreadableRaw],{type:'application/json'}),url=URL.createObjectURL(blob),link=document.createElement('a');
  link.href=url;link.download='matrix-original-recovery.json';document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  document.querySelector('#storage-recovery-message').textContent='Исходные данные скачаны без изменений. Храните файл в безопасном месте.';
 }catch{document.querySelector('#storage-recovery-message').textContent='Не удалось скачать исходные данные. Не очищайте данные браузера.'}
});
document.querySelector('#export-local').addEventListener('click',()=>{
 try{
  const content=JSON.stringify({format:'giftos-local-matrices',version:1,exported_at:new Date().toISOString(),matrices:states},null,2);
  const blob=new Blob([content],{type:'application/json'}),url=URL.createObjectURL(blob),link=document.createElement('a');
  link.href=url;link.download='matrix-local-backup.json';document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  document.querySelector('#export-message').textContent=storageBlocked||storageConflict?'Скачана копия текущего временного состояния этой вкладки. Она может отличаться от сохранённых данных.':'Копия скачана. Данные не отправлены на сервер.';
 }catch{document.querySelector('#export-message').textContent='Не удалось скачать копию. Проверьте настройки браузера.'}
});
function resetMatrix(){
 if(storageBlocked||storageConflict){alert('Сброс недоступен, пока сохранение в этой вкладке остановлено. Сначала сохраните нужную копию и обновите страницу.');return}
 const network=state(),name=matrix===0?'Старт':'Масштаб';
 const balances=network.people.reduce((sum,p)=>sum+p.balance,0);
 let pending=0;
 for(const p of network.people)for(let level=0;level<data().length;level++)if(p.paid[level]&&!p.released?.[level]&&ancestor(p,level+1))pending+=data()[level][0];
 const question=`Сбросить матрицу «${name}» в этом браузере?\n\nБудут удалены: ${network.people.length} виртуальных участников (включая корень), их балансы (${fmt(balances)}), ожидающие начисления (${fmt(pending)}) и история.\n\nДругая матрица и серверные данные не изменятся. Отменить сброс нельзя. При необходимости сначала скачайте копию обеих матриц на странице обзора.`;
 if(!confirm(question))return;
 // A different tab may have saved while the confirmation dialog was open.
 try{if(localStorage.getItem(STORAGE_KEY)!==storageSnapshot){storageConflict=true;saveStates();return}}
 catch{alert('Не удалось проверить данные браузера. Сброс отменён.');return}
 states[matrix]=fresh();selected=0;parentId=0;viewId=0;slotPage=0;chosenSlot=null;collapsed=new Set();treeQuery='';latestMilestone=null;latestActionTrace=null;document.querySelector('#tree-search').value='';render();
}
document.querySelector('#reset').addEventListener('click',resetMatrix);render();

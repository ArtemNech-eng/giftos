const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

// Exercise the actual browser implementation with a minimal DOM, without dependencies.
function setup(storage) {
  const elements = new Map();
  function element() { return { innerHTML:'', textContent:'', value:'', disabled:false, dataset:{}, style:{}, classList:{toggle(){}}, replaceChildren(){this.innerHTML=''}, addEventListener(){} }; }
  const document = { querySelector(s) { if (!elements.has(s)) elements.set(s,element()); return elements.get(s); }, querySelectorAll(){ return []; } };
  const memory={value:null,getItem(){return this.value},setItem(k,v){this.value=v}};
  const context = vm.createContext({document, Intl, localStorage: storage || memory, confirm:()=>true, alert() {}});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../script.js'),'utf8'),context);
  const run = code => vm.runInContext(code,context);
  return {run, setGlobal(key,value){context[key]=value}, add(parent) {run(`parentId=${parent}; addPerson()`);}, snapshot() {return JSON.parse(run('JSON.stringify(states[matrix])'));}};
}

test('two direct activations open level two and preserve the remaining balance',()=>{
 const a=setup(); a.add(0); let root=a.snapshot().people[0];
 assert.equal(root.balance,300); assert.equal(root.active,1);
 a.add(0); root=a.snapshot().people[0];
 assert.equal(root.active,2); assert.equal(root.balance,200);
 assert.equal(a.run('data()[3][2]'),38400);
});

test('grandchildren pay their parent at level one, and root only on their level two activation',()=>{
 const a=setup(); a.add(0);a.add(0);a.add(1);a.add(1);a.add(2);a.add(2);
 let p=a.snapshot().people;
 assert.equal(p[0].balance,200); assert.equal(p[1].balance,200);assert.equal(p[2].balance,200);
 assert.equal(p[1].active,2); assert.equal(p[2].active,2);
 // Two invitations for each grandchild open their level two, crediting their grandparent.
 for(const id of [3,4,5,6]){a.add(id);a.add(id)}
 p=a.snapshot().people;
 assert.equal(p[0].active,3); assert.equal(p[0].balance,900);
 for(const id of [3,4,5,6])assert.equal(p[id].active,2);
});

test('a closed level holds rewards until it opens, without paying twice',()=>{
 const a=setup();
 // Build depth and simulate a level-two activation before its owner opens that level.
 a.add(0); a.add(1);
 a.run('activate(state().people[2],1)');
 let s=a.snapshot(); assert.equal(s.people[0].balance,300); assert.equal(s.people[0].active,1);
 a.add(0); s=a.snapshot();
 assert.equal(s.people[0].active,2); assert.equal(s.people[0].balance,600); // 600 - 400 + 400 pending
 assert.equal(s.people[2].released[1],true);
 // Later actions cannot pay the held reward a second time.
 a.add(3);s=a.snapshot();assert.equal(s.people[0].balance,600);
});

test('two invitation limit and matrices have independent balances',()=>{
 const a=setup(); a.add(0);a.add(0);a.add(0);assert.equal(a.snapshot().people.length,3);
 a.run('matrix=1'); assert.equal(a.snapshot().people.length,1);
 a.add(0);a.add(0);let root=a.snapshot().people[0];
 assert.equal(root.active,2);assert.equal(root.balance,23333);
 a.run('matrix=0');root=a.snapshot().people[0];assert.equal(root.balance,200);
});


test('progress survives a reload and reset affects only the chosen matrix',()=>{
 const store={data:{},getItem(k){return this.data[k] ?? null},setItem(k,v){this.data[k]=v}};
 const a=setup(store); a.add(0);a.add(0); a.run('matrix=1');a.add(0);
 const b=setup(store); assert.equal(b.snapshot().people[0].balance,200);
 b.run('matrix=1');assert.equal(b.snapshot().people[0].balance,35000);
 // The same operation performed by the reset handler persists on render.
 b.run('states[matrix]=fresh(); render()');
 const c=setup(store); assert.equal(c.snapshot().people[0].balance,200);
 c.run('matrix=1');assert.equal(c.snapshot().people.length,1);
});

test('invalid saved data is ignored safely',()=>{
 const store={getItem(){return '{bad json'},setItem(){}};
 assert.equal(setup(store).snapshot().people.length,1);
});

test('pending totals show only unpaid rewards and clear after opening',()=>{
 const a=setup(); a.add(0); a.add(1); a.run('activate(state().people[2],1);render()');
 assert.equal(a.run("document.querySelector('#dash-pending').textContent"),'400 ₽');
 assert.equal(a.run("document.querySelector('#pending-level').textContent"),'0 ₽');
 a.run('selected=1;render()');
 assert.equal(a.run("document.querySelector('#pending-level').textContent"),'400 ₽');
 a.add(0);
 assert.equal(a.run("document.querySelector('#dash-pending').textContent"),'0 ₽');
 assert.equal(a.run("document.querySelector('#pending-level').textContent"),'0 ₽');
});

test('participant cabinet shows that participant’s balance and slots',()=>{
 const a=setup();a.add(0);a.add(0);a.add(1);
 a.run('viewId=1;selected=0;render()');
 assert.equal(a.run("document.querySelector('#view-name').textContent"),'Партнёр 1');
 assert.equal(a.run("document.querySelector('#dash-balance').textContent"),'300 ₽');
 assert.equal(a.run("document.querySelector('#progress-label').textContent"),'1 / 2');
 a.run('viewId=0;render()');
 assert.equal(a.run("document.querySelector('#dash-balance').textContent"),'200 ₽');
 assert.equal(a.run("document.querySelector('#progress-label').textContent"),'2 / 2');
});

test('journal records participant-specific credits, debits, pending and release with balances',()=>{
 const a=setup(); a.add(0); a.add(1); a.run('activate(state().people[2],1);render()');
 let root=a.snapshot().people[0];
 assert.equal(root.journal[0].kind,'pending'); assert.equal(root.journal[0].amount,400); assert.equal(root.journal[0].balance,300);
 a.add(0);root=a.snapshot().people[0];
 assert.deepEqual(root.journal.filter(x=>['credit','debit','pending'].includes(x.kind)).slice(0,4).map(x=>[x.kind,x.amount,x.balance]),[['credit',400,600],['debit',-400,200],['credit',300,600],['pending',400,300]]);
 a.run('viewId=1;render()');
 assert.equal(a.run("document.querySelector('#journal-name').textContent"),'Партнёр 1');
 assert.match(a.run("document.querySelector('#journal').innerHTML"),/Активирован уровень 1/);
});


test('slot positions preserve empty branches and support pages',()=>{
 const a=setup();a.add(0);a.add(0);a.add(2);
 a.run('selected=1;render()');
 const html=a.run("document.querySelector('#slots').innerHTML");
 assert.match(html,/Слот 1: Свободен/);assert.match(html,/Слот 3: Ожидает активации, Партнёр 3/);
 a.run('chosenSlot=2;render()');
 assert.match(a.run("document.querySelector('#slot-detail').textContent"),/Партнёр 3.*ожидает активации/);
 a.run('selected=11;slotPage=127;chosenSlot=null;render()');
 assert.equal(a.run("document.querySelector('#slot-page').textContent"),'4065–4096 из 4096');
});

test('overview summarizes the selected participant by generation and pending state',()=>{
 const a=setup();a.add(0);a.add(1);a.run('activate(state().people[2],1);render()');
 let summary=JSON.parse(a.run('JSON.stringify(overviewLevelProgress(state().people,0,data()))'));
 assert.deepEqual(summary[0],{occupied:1,activated:1,pending:0});
 assert.deepEqual(summary[1],{occupied:1,activated:1,pending:400});
 assert.match(a.run("document.querySelector('#overview-level-grid').innerHTML"),/Ожидает<\/span><strong>400 ₽/);
 a.add(0);summary=JSON.parse(a.run('JSON.stringify(overviewLevelProgress(state().people,0,data()))'));
 assert.deepEqual(summary[0],{occupied:2,activated:2,pending:0});assert.equal(summary[1].pending,0);
 a.run('viewId=1;render()');assert.equal(a.run("document.querySelector('#overview-level-name').textContent"),'Партнёр 1');
 summary=JSON.parse(a.run('JSON.stringify(overviewLevelProgress(state().people,1,data()))'));
 assert.deepEqual(summary[0],{occupied:1,activated:1,pending:0});assert.equal(summary[1].occupied,0);
});

test('overview uses selected matrix and does not count unrelated branches',()=>{
 const a=setup();a.add(0);a.add(0);a.add(2);
 let summary=JSON.parse(a.run('JSON.stringify(overviewLevelProgress(state().people,1,data()))'));
 assert.equal(summary[0].occupied,0);assert.equal(summary[1].occupied,0);
 a.run('matrix=1;viewId=0;render()');
 summary=JSON.parse(a.run('JSON.stringify(overviewLevelProgress(state().people,0,data()))'));
 assert.equal(summary[0].occupied,0);assert.match(a.run("document.querySelector('#overview-level-grid').innerHTML"),/4096/);
});

test('overview filters preserve real level numbers and follow participant and matrix',()=>{
 const a=setup();a.add(0);a.add(1);a.run('activate(state().people[2],1);overviewLevelFilter="pending";render()');
 assert.equal(a.run("document.querySelector('#overview-level-count').textContent"),'Показано: 1 из 12');
 assert.match(a.run("document.querySelector('#overview-level-grid').innerHTML"),/data-overview-level="1"/);
 a.run('viewId=1;render()');assert.equal(a.run("document.querySelector('#overview-level-count').textContent"),'Показано: 0 из 12');
 assert.match(a.run("document.querySelector('#overview-level-grid').innerHTML"),/Подходящих сундуков нет/);
 a.run('matrix=1;viewId=0;overviewLevelFilter="open";render()');
 assert.equal(a.run("document.querySelector('#overview-level-count').textContent"),'Показано: 1 из 12');
 a.run('overviewLevelFilter="locked";render()');assert.equal(a.run("document.querySelector('#overview-level-count').textContent"),'Показано: 11 из 12');
});

test('pending breakdown lists only the selected owner’s unpaid rewards and clears after release',()=>{
 const a=setup();a.add(0);a.add(1);a.run('activate(state().people[2],1);render()');
 let html=a.run("document.querySelector('#pending-breakdown-list').innerHTML");
 assert.match(html,/data-pending-person="2" data-pending-level="1"/);assert.match(html,/Партнёр 2/);assert.match(html,/400 ₽/);
 a.run('viewId=1;render()');assert.match(a.run("document.querySelector('#pending-breakdown-list').innerHTML"),/Сейчас ожидающих начислений нет/);
 a.run('viewId=0');a.add(0);assert.match(a.run("document.querySelector('#pending-breakdown-list').innerHTML"),/Сейчас ожидающих начислений нет/);
});

test('unreadable saved data is never overwritten by rendering or simulation actions',()=>{
 const store={data:'{bad json',writes:0,getItem(){return this.data},setItem(k,v){this.data=v;this.writes++}};
 const a=setup(store);a.add(0);a.run('states[matrix]=fresh();render()');
 assert.equal(store.data,'{bad json');assert.equal(store.writes,0);
 assert.equal(a.run("document.querySelector('#storage-warning').hidden"),false);
 assert.equal(a.run("document.querySelector('#storage-recover').hidden"),false);
 assert.match(a.run("document.querySelector('#storage-warning-message').textContent"),/не перезаписан/);
});

test('storage read and write failures produce visible warnings without destroying saved data',()=>{
 let writes=0;const a=setup({getItem(){throw Error('blocked')},setItem(){writes++}});
 a.add(0);assert.equal(writes,0);assert.equal(a.run("document.querySelector('#storage-recover').hidden"),true);
 assert.match(a.run("document.querySelector('#storage-warning-message').textContent"),/Не удалось прочитать/);
 const b=setup({getItem(){return null},setItem(){throw Error('quota')}});
 assert.equal(b.run("document.querySelector('#storage-warning').hidden"),false);
 assert.match(b.run("document.querySelector('#storage-warning-message').textContent"),/Скачайте копию/);
});

test('an older tab does not overwrite newer matrix data',()=>{
 const store={value:null,getItem(){return this.value},setItem(k,v){this.value=v}};
 const first=setup(store),second=setup(store);
 first.add(0);const latest=store.value;
 second.add(0);assert.equal(store.value,latest);
 assert.equal(second.run("document.querySelector('#storage-warning').hidden"),false);
 assert.match(second.run("document.querySelector('#storage-warning-message').textContent"),/другой вкладке/);
 second.add(1);assert.equal(store.value,latest);
 const refreshed=setup(store);assert.equal(refreshed.snapshot().people.length,2);
});

test('reset explains its scope and leaves the other matrix intact',()=>{
 const a=setup();a.add(0);a.run('matrix=1');a.add(0);
 a.run('var resetQuestion="";confirm=(text)=>{resetQuestion=text;return false};resetMatrix()');
 assert.equal(a.snapshot().people.length,2);
 assert.match(a.run('resetQuestion'),/«Масштаб»/);assert.match(a.run('resetQuestion'),/35\s?000 ₽/);assert.match(a.run('resetQuestion'),/Другая матрица и серверные данные не изменятся/);
 a.run('confirm=()=>true;resetMatrix()');assert.equal(a.snapshot().people.length,1);
 a.run('matrix=0');assert.equal(a.snapshot().people.length,2);
});

test('reset refuses to overwrite a change made during confirmation',()=>{
 const store={value:null,getItem(){return this.value},setItem(k,v){this.value=v}};
 const a=setup(store);a.add(0);
 const later=setup(store);later.run('matrix=1');
 // The other tab writes while the confirmation is displayed.
 let latest; a.setGlobal('triggerOther',()=>{later.add(0);latest=store.value});
 a.run('confirm=()=>{triggerOther();return true};resetMatrix()');assert.equal(store.value,latest);
 assert.equal(a.snapshot().people.length,2);
 assert.equal(a.run('storageConflict'),true);
});

test('invalid stored tree, activation flags or journal stay untouched and show recovery warning',()=>{
 const good=setup();good.add(0);good.add(0);
 const valid=JSON.parse(good.run('JSON.stringify(states)'));
 const variants=[
  x=>x[0].people.push({id:3,parent:0,name:'лишний',balance:0,active:1,paid:[]}),
  x=>{x[0].people[0].journal=[null]},
  x=>{x[0].people[1].paid=['true']},
  x=>{x[0].people[0].journal={}},
 ];
 for(const corrupt of variants){
  const data=structuredClone(valid);corrupt(data);const raw=JSON.stringify(data);
  const store={value:raw,getItem(){return this.value},setItem(k,v){this.value=v}};
  const app=setup(store);app.add(0);assert.equal(store.value,raw);
  assert.equal(app.run("document.querySelector('#storage-recover').hidden"),false);
 }
});

test('older local records with sparse activation flags and no journal still load',()=>{
 const a=setup();a.add(0);const saved=JSON.parse(a.run('JSON.stringify(states)'));
 saved[0].people[1].paid=[true,null,true];delete saved[0].people[1].journal;
 const store={value:JSON.stringify(saved),getItem(){return this.value},setItem(k,v){this.value=v}};
 const b=setup(store);assert.equal(b.snapshot().people.length,2);assert.equal(b.run('storageBlocked'),false);
});

test('local backup restoration replaces both matrices only after confirmation',()=>{
 const a=setup();a.add(0);a.run('matrix=1');a.add(0);a.add(0);
 const exported=a.run('JSON.stringify({format:"giftos-local-matrices",version:1,matrices:states})');
 const b=setup();b.add(0);b.add(0);
 b.setGlobal('backupText',exported);
 b.run('localRestoreCandidate={matrices:parseLocalBackup(backupText),current:JSON.stringify(states),snapshot:storageSnapshot};confirm=()=>false;confirmLocalRestore()');
 assert.equal(b.snapshot().people.length,3);
 b.run('confirm=()=>true;confirmLocalRestore()');assert.equal(b.snapshot().people.length,2);
 b.run('matrix=1');assert.equal(b.snapshot().people.length,3);assert.equal(b.snapshot().people[0].balance,23333);
 assert.match(b.run("document.querySelector('#local-restore-result').textContent"),/восстановлены/);
});

test('backup restore rejects invalid formats and stale previews without replacing data',()=>{
 const a=setup();assert.throws(()=>a.run('parseLocalBackup("{}")'));
 a.run('localRestoreCandidate={matrices:JSON.parse(JSON.stringify(states)),current:JSON.stringify(states),snapshot:storageSnapshot}');
 a.add(0);a.run('confirmLocalRestore()');assert.equal(a.snapshot().people.length,2);
 assert.match(a.run("document.querySelector('#local-restore-result').textContent"),/изменились/);
});

test('restore rejects another tab’s change and write failure without changing memory',()=>{
 const store={value:null,fail:false,getItem(){return this.value},setItem(k,v){if(this.fail)throw Error();this.value=v}};
 const a=setup(store);a.add(0);a.run('localRestoreCandidate={matrices:[fresh(),fresh()],current:JSON.stringify(states),snapshot:storageSnapshot}');
 store.fail=true;a.run('confirmLocalRestore()');assert.equal(a.snapshot().people.length,2);assert.match(a.run("document.querySelector('#local-restore-result').textContent"),/Не удалось сохранить/);
 store.fail=false;a.run('localRestoreCandidate={matrices:[fresh(),fresh()],current:JSON.stringify(states),snapshot:storageSnapshot}');
 store.value='newer';a.run('confirmLocalRestore()');assert.equal(store.value,'newer');assert.equal(a.snapshot().people.length,2);
});

test('backup preview compares both matrices including held rewards without changing state',()=>{
 const a=setup();a.add(0);a.add(1);a.run('activate(state().people[2],1);render()');
 const saved=a.run('JSON.stringify(states)');a.run('matrix=1');a.add(0);
 a.setGlobal('incoming',JSON.parse(saved));
 const preview=a.run('formatLocalRestorePreview(states,incoming)');
 assert.match(preview,/«Старт»/);assert.match(preview,/«Масштаб»/);
 assert.match(preview,/Ожидающие начисления: 400 ₽ → 400 ₽/);
 assert.match(preview,/Участники, включая корень: 2 → 1/);
 assert.match(preview,/не достоверность истории/);assert.equal(a.snapshot().people.length,2);
});

test('backup summary uses exact integer totals and counts only owners in the selected network',()=>{
 const a=setup();a.add(0);a.add(1);a.run('activate(state().people[2],1)');
 assert.equal(a.run('String(localBackupSummary(states[0],0).pending)'),'400');
 a.run('states[0].people[0].balance=9007199254740991;states[0].people[1].balance=9007199254740991');
 assert.equal(a.run('String(localBackupSummary(states[0],0).balances)'),'18014398509481982');
});

test('journey reflects the selected participant, matrix and completion without invented progress',()=>{
 const a=setup();
 assert.equal(a.run("document.querySelector('#journey-levels').textContent"),'1 из 12 сундуков открыто');
 assert.match(a.run("document.querySelector('#journey-next').textContent"),/02/);
 a.add(0);assert.equal(a.run("document.querySelector('#journey-funding-fill').style.width"),'75%');
 a.add(0);assert.match(a.run("document.querySelector('#journey-next').textContent"),/03/);
 a.run('viewId=1;render()');assert.equal(a.run("document.querySelector('#journey-person').textContent"),'Партнёр 1');
 a.run('matrix=1;viewId=0;render()');assert.match(a.run("document.querySelector('#journey-funding-value').textContent"),/46\s?667/);
 a.run('state().people[0].active=12;render()');assert.equal(a.run("document.querySelector('#journey-next').textContent"),'Все сундуки открыты');
});


test('reward path reflects recorded slot state without inventing outcomes',()=>{
 const a=setup();
 assert.equal(a.run('rewardPathState(null,0)'), 'empty');
 assert.equal(a.run("rewardPathState({active:0,paid:[],released:[]},0)"), 'not_active');
 assert.equal(a.run("rewardPathState({active:1,paid:[true],released:[]},0)"), 'pending');
 assert.equal(a.run("rewardPathState({active:1,paid:[true],released:[true]},0)"), 'credited');
 assert.equal(a.run("rewardPathState({active:1,paid:[],released:[]},0)"), 'unknown');
 a.run("renderRewardPath({name:'<script>',active:1,paid:[true],released:[true]},{name:'<owner>'},0,300,[])");
 assert.match(a.run("document.querySelector('#reward-path-steps').innerHTML"), /&lt;script&gt;/);
 assert.match(a.run("document.querySelector('#reward-path-steps').innerHTML"), /&lt;owner&gt;/);
 assert.match(a.run("document.querySelector('#reward-path-note').textContent"), /баланс может отличаться/);
});


test('invitation path shows only real chain to exact owner, not another branch',()=>{
 const a=setup();a.add(0);a.add(0);a.add(1);a.add(3);
 assert.equal(a.run('rewardInvitationChain(state().people,state().people.find(p=>p.id===4),state().people[0],2).map(p=>p.id).join(",")'),'0,1,3,4');
 assert.equal(a.run('rewardInvitationChain(state().people,state().people.find(p=>p.id===4),state().people.find(p=>p.id===2),2).length'),0);
 assert.equal(a.run('rewardInvitationChain(state().people,state().people.find(p=>p.id===4),state().people[0],0).length'),0);
});

test('milestone appears only when viewed participant automatically opens a chest',()=>{
 const a=setup();a.add(0);assert.equal(a.run('latestMilestone'),null);a.add(0);
 assert.equal(a.run('latestMilestone.to'),2);assert.equal(a.run('latestMilestone.personId'),0);assert.equal(a.run('latestMilestone.balance'),200);
 assert.equal(a.run("document.querySelector('#milestone-notice').hidden"),false);assert.match(a.run("document.querySelector('#milestone-description').textContent"),/200/);
 a.run('viewId=1;render()');assert.equal(a.run("document.querySelector('#milestone-notice').hidden"),true);
 a.run('viewId=0;matrix=1;render()');assert.equal(a.run("document.querySelector('#milestone-notice').hidden"),true);
});

test('last action trace uses only selected person’s actual new events in order',()=>{
 const a=setup();a.add(0);assert.equal(a.run('latestActionTrace.events.length'),1);assert.equal(a.run('latestActionTrace.events[0].kind'),'credit');
 a.add(0);assert.equal(a.run("latestActionTrace.events.map(e=>e.kind).join(',')"),'credit,debit,activation,info');
 assert.equal(a.run('latestActionTrace.events[0].balance'),600);assert.equal(a.run('latestActionTrace.events[1].balance'),200);
 assert.match(a.run("document.querySelector('#action-trace-list').innerHTML"),/Автоматическое открытие/);
 a.run('viewId=2;render()');assert.equal(a.run("document.querySelector('#action-trace').hidden"),false);
 a.run('viewId=0;matrix=1;render()');assert.equal(a.run("document.querySelector('#action-trace').hidden"),true);
});

test('last action explains when another branch received the activation',()=>{
 const a=setup();a.add(0);a.add(0);a.add(1);
 assert.equal(a.run('latestActionTrace.personId'),0);
 assert.equal(a.run('latestActionTrace.events.length'),0);
 assert.equal(a.run("document.querySelector('#action-trace').hidden"),false);
 assert.match(a.run("document.querySelector('#action-trace-context').textContent"),/Партнёр 3/);
 assert.match(a.run("document.querySelector('#action-trace-list').innerHTML"),/нет записанных событий/);
 assert.equal(a.snapshot().people[0].balance,200);
});

test('action route shows the actual direct owner even when viewing an unaffected ancestor',()=>{
 const a=setup();a.add(0);a.add(0);a.add(1);
 assert.equal(a.run('latestActionTrace.source'),'Партнёр 3');assert.equal(a.run('latestActionTrace.inviter'),'Партнёр 1');assert.equal(a.run('latestActionTrace.firstLevelState'),'credited');
 assert.equal(a.run("document.querySelector('#action-route-owner').textContent"),'Партнёр 1');assert.match(a.run("document.querySelector('#action-route-result').textContent"),/300/);
 a.run('viewId=2;render()');assert.equal(a.run("document.querySelector('#action-route-owner').textContent"),'');
});

test('reward chain renders only actual participants with safe interactive labels',()=>{
 const a=setup();a.add(0);a.add(1);
 a.run("state().people[1].name='<script>'; renderRewardPath(state().people[2],state().people[0],1,400,state().people)");
 const html=a.run("document.querySelector('#reward-path-chain-list').innerHTML");
 assert.match(html,/data-reward-chain-person="0"/);assert.match(html,/data-reward-chain-person="1"/);assert.match(html,/data-reward-chain-person="2"/);
 assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<script>/);assert.equal(a.run('rewardChainIds.size'),3);
 a.run('renderRewardPath(null,state().people[0],1,400,state().people)');assert.equal(a.run('rewardChainIds.size'),0);
});

test('action route navigation resolves only matching current snapshot and existing people',()=>{
 const a=setup();a.add(0);a.add(1);
 assert.equal(a.run("actionRoutePerson(latestActionTrace,'source',state().people,matrix,viewId).id"),2);
 assert.equal(a.run("actionRoutePerson(latestActionTrace,'owner',state().people,matrix,viewId).id"),1);
 assert.equal(a.run("actionRoutePerson(latestActionTrace,'owner',state().people,1,viewId)"),null);
 assert.equal(a.run("actionRoutePerson(latestActionTrace,'source',state().people,matrix,2).id"),2);
 assert.equal(a.run("actionRoutePerson(latestActionTrace,'other',state().people,matrix,viewId)"),null);
 assert.equal(a.run("actionRoutePerson(latestActionTrace,'owner',[],matrix,viewId)"),null);
});

test('operation impact lists exactly participants with new events, including cascading events',()=>{
 const a=setup();a.add(0);a.add(0);a.add(1);
 assert.equal(a.run('latestActionTrace.affected.map(p=>p.id).join(",")'),'1,3');
 assert.equal(a.run("latestActionTrace.affected.find(p=>p.id===1).events[0].kind"),'credit');
 assert.equal(a.run("actionImpactPerson(latestActionTrace,1,state().people,matrix,viewId).id"),1);
 assert.equal(a.run("actionImpactPerson(latestActionTrace,2,state().people,matrix,viewId)"),null);
 assert.equal(a.run("actionImpactPerson(latestActionTrace,1,state().people,1,viewId)"),null);
 assert.match(a.run("document.querySelector('#action-impact-list').innerHTML"),/data-action-impact-person="3"/);
});


test('participants involved in the last action see only their own event records',()=>{
 const a=setup();a.add(0);a.add(0);a.add(1);
 assert.equal(a.run('actionTraceForParticipant(latestActionTrace,matrix,0).length'),0);
 assert.equal(a.run('actionTraceForParticipant(latestActionTrace,matrix,1)[0].kind'),'credit');
 assert.equal(a.run('actionTraceForParticipant(latestActionTrace,matrix,3)[0].kind'),'activation');
 assert.equal(a.run('actionTraceForParticipant(latestActionTrace,matrix,2)'),null);
 a.run('viewId=1;render()');assert.equal(a.run("document.querySelector('#action-trace').hidden"),false);assert.match(a.run("document.querySelector('#action-trace-list').innerHTML"),/Зачислено/);
 assert.equal(a.run('actionTraceForParticipant(latestActionTrace,1,1)'),null);
});

test('operation impact expands actual events with escaped descriptions and chronological per-person order',()=>{
 const a=setup();a.add(0);a.add(0);
 const html=a.run("document.querySelector('#action-impact-list').innerHTML");
 assert.match(html,/<details>/);assert.match(html,/Открыть в дереве/);
 assert.ok(html.indexOf('Партнёр 2 активировал уровень 1')<html.indexOf('Автоматическое открытие уровня 2'));
 assert.match(a.run("renderActionEvents([{kind:'credit',description:'<img>',amount:300,balance:300}])"),/&lt;img&gt;/);
 assert.match(a.run("renderActionEvents([{kind:'pending',description:'pending',amount:300,balance:0}])"),/Ожидает/);
});

test('cross-participant chronology records actual call order during only the latest action',()=>{
 const a=setup();a.add(0);a.add(0);
 assert.equal(a.run("latestActionTrace.chronology.map(e=>e.personId+':'+e.kind).join(',')"),'2:activation,0:credit,0:debit,0:activation,0:info');
 assert.equal(a.run('latestActionTrace.chronology[1].balance'),600);assert.equal(a.run('latestActionTrace.chronology[2].balance'),200);
 assert.equal(a.run('actionEventCollector'),null);
 a.add(1);assert.equal(a.run('latestActionTrace.chronology[0].personId'),3);assert.equal(a.run('latestActionTrace.chronology.some(e=>e.personId===2)'),false);
 assert.match(a.run("document.querySelector('#action-chronology-list').innerHTML"),/Партнёр 3/);
});

test('chronology filtering preserves original operation order and ordinal numbers',()=>{
 const a=setup();a.add(0);a.add(0);
 assert.equal(a.run("filterActionChronology(latestActionTrace.chronology,'credit').map(x=>x.number).join(',')"),'2');
 assert.equal(a.run("filterActionChronology(latestActionTrace.chronology,'debit').map(x=>x.number).join(',')"),'3');
 assert.equal(a.run("filterActionChronology(latestActionTrace.chronology,'pending').length"),0);
 a.run("chronologyFilter='debit';renderActionChronology(latestActionTrace)");
 assert.match(a.run("document.querySelector('#action-chronology-count').textContent"),/1 из 5/);
 assert.match(a.run("document.querySelector('#action-chronology-list').innerHTML"),/>3<\/span>/);
 a.add(1);assert.equal(a.run('chronologyFilter'),'all');
});

test('manual replay displays existing chronological events without changing state',()=>{
 const a=setup();a.add(0);a.add(0);const before=JSON.stringify(a.snapshot());
 assert.equal(a.run('actionReplayIndex'),0);assert.equal(a.run("document.querySelector('#action-replay-count').textContent"),'1 / 5');
 a.run('stepActionReplay(1)');assert.equal(a.run("document.querySelector('#action-replay-kind').textContent"),'Зачислено');assert.match(a.run("document.querySelector('#action-replay-balance').textContent"),/600/);
 a.run('stepActionReplay(1)');assert.equal(a.run("document.querySelector('#action-replay-kind').textContent"),'Автоматическое открытие');assert.match(a.run("document.querySelector('#action-replay-balance').textContent"),/200/);
 assert.equal(JSON.stringify(a.snapshot()),before);a.add(1);assert.equal(a.run('actionReplayIndex'),0);
});

const {test}=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');
function setup(storage,random,clock){
 const elements=new Map(),handlers={},docHandlers={};function element(){return {textContent:'',value:'',disabled:false,style:{},listeners:{},addEventListener(k,f){this.listeners[k]=f},setAttribute(k,v){this[k]=v},scrollIntoView(){},querySelector(){return this.child||=element()}}}
 const document={addEventListener(k,f){docHandlers[k]=f},visibilityState:'visible',querySelectorAll(){return []},getElementById(id){if(!elements.has(id))elements.set(id,element());return elements.get(id)}};
 const memory=storage||{data:new Map(),get value(){return this.getItem('giftos-pet-v1')},set value(v){if(v===null)this.data.delete('giftos-pet-v1');else this.data.set('giftos-pet-v1',v)},getItem(k){return this.data.get(k)??null},setItem(k,v){this.data.set(k,v)}};
 vm.runInNewContext(fs.readFileSync('pet.js','utf8'),{document,localStorage:memory,window:{addEventListener(k,f){handlers[k]=f}},confirm:()=>true,setTimeout,clearTimeout,Date:{now:clock||Date.now},Math:Object.assign(Object.create(Math),{random:random||Math.random})});
 return {el:id=>document.getElementById(id),memory,handlers,docHandlers,click(id){docHandlers.click?.();document.getElementById(id).listeners.click()},state(){return JSON.parse(memory.value)}};
}
test('pet levels up after play; energy, care and saved state remain bounded',()=>{
 const a=setup();a.click('pet-play');a.click('pet-play');a.click('pet-play');assert.equal(a.state().xp,30);assert.equal(a.state().energy,70);assert.equal(a.el('pet-level').textContent,'Уровень 2');
 a.click('pet-feed');assert.equal(a.state().energy,85);a.click('pet-rest');assert.equal(a.state().energy,100);assert.equal(a.state().mood,100);
 const b=setup(a.memory);assert.equal(b.el('pet-level').textContent,'Уровень 2');assert.equal(b.el('pet-energy').textContent,'100 / 100');
});
test('empty energy blocks play, reset is isolated, and names are text',()=>{
 const a=setup();for(let i=0;i<10;i++)a.click('pet-play');const before=a.memory.value;a.click('pet-play');assert.equal(a.memory.value,before);
 a.el('pet-name-input').value='<Lumi>';a.el('pet-name-form').listeners.submit({preventDefault(){}});assert.equal(a.el('pet-name-heading').textContent,'<Lumi>');a.click('pet-reset');assert.equal(a.state().xp,0);assert.equal(a.state().name,'Луми');
});
test('corrupt data, write failure and cross-tab conflict cannot overwrite progress',()=>{
 const corrupt={value:'not json',getItem(){return this.value},setItem(){throw Error('must not write')}};const a=setup(corrupt);assert.equal(a.el('pet-play').disabled,true);assert.equal(corrupt.value,'not json');
 const fail={value:null,getItem(){return this.value},setItem(){throw Error('quota')}};const b=setup(fail);b.click('pet-play');assert.equal(b.el('pet-xp').textContent,'0');assert.match(b.el('pet-message').textContent,/не применено/);
 const c=setup();c.memory.value='another-tab';c.click('pet-play');assert.equal(c.memory.value,'another-tab');assert.equal(c.el('pet-play').disabled,true);
});


test('two companions keep independent progress and reset affects only the selected companion',()=>{
 const a=setup();a.click('pet-play');assert.equal(a.state().xp,10);
 a.click('pet-select-mira');assert.equal(a.el('pet-name-heading').textContent,'Мира');assert.equal(a.el('pet-xp').textContent,'0');assert.match(a.el('pet-portrait-image').src,/pet-companion-second/);
 a.click('pet-play');a.click('pet-play');assert.equal(JSON.parse(a.memory.getItem('giftos-pet-mira-v1')).xp,20);assert.equal(a.state().xp,10);
 a.click('pet-reset');assert.equal(JSON.parse(a.memory.getItem('giftos-pet-mira-v1')).xp,0);assert.equal(a.state().xp,10);
 a.click('pet-select-lumi');assert.equal(a.el('pet-xp').textContent,'10');assert.equal(a.el('pet-select-lumi')['aria-pressed'],'true');
});

test('third companion has an independent save and reset',()=>{
 const a=setup();a.click('pet-play');a.click('pet-select-mira');a.click('pet-play');a.click('pet-select-soli');
 assert.equal(a.el('pet-name-heading').textContent,'Солли');assert.equal(a.el('pet-xp').textContent,'0');assert.match(a.el('pet-portrait-image').src,/pet-companion-third/);
 a.click('pet-play');a.click('pet-play');assert.equal(JSON.parse(a.memory.getItem('giftos-pet-soli-v1')).xp,20);a.click('pet-reset');assert.equal(JSON.parse(a.memory.getItem('giftos-pet-soli-v1')).xp,0);
 assert.equal(a.state().xp,10);assert.equal(JSON.parse(a.memory.getItem('giftos-pet-mira-v1')).xp,10);
});

test('spark mini-game saves once, caps experience, and does not affect another companion',()=>{
 const a=setup(),lumiBefore=a.memory.value;a.click('pet-select-mira');a.click('pet-mini-start');assert.equal(a.el('pet-mini-start').disabled,true);
 const chosen=[0,1,2].find(i=>!a.el(`pet-mini-${i}`).disabled);a.click(`pet-mini-${chosen}`);
 const saved=JSON.parse(a.memory.getItem('giftos-pet-mira-v1'));assert.equal(saved.energy,90);assert.ok([10,20].includes(saved.xp));
 const old=a.memory.getItem('giftos-pet-mira-v1');a.click(`pet-mini-${chosen}`);assert.equal(a.memory.getItem('giftos-pet-mira-v1'),old);assert.equal(a.memory.getItem('giftos-pet-v1'),lumiBefore);
 a.click('pet-mini-start');a.click('pet-select-soli');assert.equal(a.el('pet-mini-start').disabled,false);assert.equal(a.el('pet-mini-0').disabled,true);
});

test('room item unlocks at level two and remains separate for each companion',()=>{
 const a=setup();a.click('room-select-legacy');const before=a.memory.value;assert.equal(a.el('pet-room-select-plant').disabled,true);a.click('pet-room-select-plant');assert.equal(a.memory.value,before);
 a.click('pet-play');a.click('pet-play');a.click('pet-play');assert.equal(a.el('pet-room-select-plant').disabled,false);a.click('pet-room-select-plant');
 assert.deepEqual(a.state().roomItems,['plant']);assert.equal(a.el('pet-room-plant').hidden,false);
 a.click('pet-select-mira');assert.equal(a.el('pet-room-plant').hidden,true);assert.equal(a.el('pet-room-select-plant').disabled,true);
 a.click('pet-select-lumi');assert.equal(a.el('pet-room-plant').hidden,false);a.click('pet-room-none');assert.deepEqual(a.state().roomItems,[]);
});
test('legacy saves work and room changes preserve an unsaved name draft',()=>{
 const a=setup();a.memory.value=JSON.stringify({version:1,name:'Луми',xp:30,energy:70,mood:70});const b=setup(a.memory);
 b.el('pet-name-input').value='Новое имя';b.click('pet-room-select-plant');assert.equal(b.el('pet-name-input').value,'Новое имя');assert.deepEqual(b.state().roomItems,['plant']);
 const invalid={value:JSON.stringify({version:1,name:'Луми',xp:0,energy:100,mood:70,roomItem:'plant'}),getItem(){return this.value},setItem(){throw Error('must not write')}};const c=setup(invalid);assert.equal(c.el('pet-play').disabled,true);
});

test('room ornaments unlock independently and coexist with previous legacy plant',()=>{
 const a=setup();a.memory.value=JSON.stringify({version:1,name:'Луми',xp:30,energy:100,mood:70,roomItem:'plant'});
 const b=setup(a.memory);assert.equal(b.el('pet-room-plant').hidden,false);assert.equal(b.el('pet-room-select-lamp').disabled,true);assert.equal(b.el('pet-room-select-rug').disabled,true);
 b.click('pet-play');b.click('pet-play');b.click('pet-play');assert.equal(b.el('pet-room-select-lamp').disabled,false);assert.equal(b.el('pet-room-select-rug').disabled,true);b.click('pet-room-select-lamp');assert.deepEqual(b.state().roomItems,['plant','lamp']);assert.equal(b.el('pet-room-plant').hidden,false);assert.equal(b.el('pet-room-lamp').hidden,false);
 b.click('pet-play');b.click('pet-play');b.click('pet-play');b.click('pet-room-select-rug');assert.deepEqual(b.state().roomItems,['plant','lamp','rug']);b.click('pet-room-select-lamp');assert.deepEqual(b.state().roomItems,['plant','rug']);assert.equal(b.el('pet-room-lamp').hidden,true);
 b.click('pet-room-none');assert.deepEqual(b.state().roomItems,[]);
});
test('invalid or locked decoration arrays cannot overwrite saved data',()=>{
 for(const items of [['lamp'],['plant','plant'],['__proto__']]){
  const invalid={value:JSON.stringify({version:1,name:'Луми',xp:30,energy:100,mood:70,roomItems:items}),getItem(){return this.value},setItem(){throw Error('must not write')}};
  const a=setup(invalid);assert.equal(a.el('pet-play').disabled,true);
 }
});

const backupFile=(companion,pet)=>({size:500,text:async()=>JSON.stringify({format:'giftos-pet-backup',version:1,companion,pet})});
const backupPet=(name='Луми',xp=30)=>({version:1,name,xp,energy:80,mood:60,roomItems:['plant']});
test('pet backup previews then restores only the matching selected companion',async()=>{
 const a=setup();a.click('pet-play');const before=a.memory.value;
 await a.el('pet-backup-file').listeners.change({target:{files:[backupFile('lumi',backupPet())]}});
 assert.equal(a.memory.value,before);assert.match(a.el('pet-backup-preview').textContent,/Ничего ещё не изменено/);assert.equal(a.el('pet-backup-restore').disabled,false);
 a.click('pet-backup-restore');assert.equal(a.state().xp,30);assert.deepEqual(a.state().roomItems,['plant']);assert.equal(a.memory.getItem('giftos-pet-mira-v1'),null);
});
test('backup restore rejects stale previews, wrong characters and malformed files',async()=>{
 const a=setup();await a.el('pet-backup-file').listeners.change({target:{files:[backupFile('mira',backupPet())]}});assert.equal(a.el('pet-backup-restore').disabled,true);
 await a.el('pet-backup-file').listeners.change({target:{files:[backupFile('lumi',backupPet('bad',0))]}});assert.equal(a.el('pet-backup-restore').disabled,true);
 await a.el('pet-backup-file').listeners.change({target:{files:[backupFile('lumi',backupPet())]}});a.click('pet-play');const current=a.memory.value;a.click('pet-backup-restore');assert.equal(a.memory.value,current);assert.match(a.el('pet-backup-preview').textContent,/изменился/);
 await a.el('pet-backup-file').listeners.change({target:{files:[{size:16385,text:async()=>''}]}});assert.match(a.el('pet-backup-preview').textContent,/слишком большой/);
});
test('pending backup reads cannot replace the newly selected companion',async()=>{
 const a=setup(),before=a.memory.value;let finish;const pending=a.el('pet-backup-file').listeners.change({target:{files:[{size:100,text:()=>new Promise(resolve=>finish=resolve)}]}});
 a.click('pet-select-mira');finish(JSON.stringify({format:'giftos-pet-backup',version:1,companion:'lumi',pet:backupPet()}));await pending;
 assert.equal(a.el('pet-backup-restore').disabled,true);assert.equal(a.memory.value,before);assert.equal(JSON.parse(a.memory.getItem('giftos-pet-mira-v1')).xp,0);
});

test('backup read rejects progress changed while file is being read',async()=>{
 const a=setup();let finish;const pending=a.el('pet-backup-file').listeners.change({target:{files:[{size:100,text:()=>new Promise(resolve=>finish=resolve)}]}});
 a.click('pet-play');const before=a.memory.value;finish(JSON.stringify({format:'giftos-pet-backup',version:1,companion:'lumi',pet:backupPet()}));await pending;
 assert.equal(a.el('pet-backup-restore').disabled,true);assert.equal(a.memory.value,before);assert.match(a.el('pet-backup-preview').textContent,/изменился/);
});

test('placed room objects show explicit individual remove action and can be placed again',()=>{
 const a=setup();a.memory.value=JSON.stringify({version:1,name:'Луми',xp:90,energy:100,mood:70,roomItems:[]});const b=setup(a.memory);
 for(const [item,noun] of [['plant','растение'],['lamp','светильник'],['rug','коврик']]){
  const button=b.el(`pet-room-select-${item}`);assert.match(button.textContent,new RegExp(`Поставить ${noun}`));b.click(`pet-room-select-${item}`);
  assert.match(button.textContent,new RegExp(`Убрать ${noun}`));assert.equal(button['aria-pressed'],'true');assert.equal(b.el(`pet-room-${item}`).hidden,false);
  b.click(`pet-room-select-${item}`);assert.match(button.textContent,new RegExp(`Поставить ${noun}`));assert.equal(button['aria-pressed'],'false');assert.equal(b.el(`pet-room-${item}`).hidden,true);
 }
 const again=setup(b.memory);assert.deepEqual(again.state().roomItems,[]);
});

test('expressive mood follows saved state and reactions do not change another companion',()=>{
 const a=setup();assert.equal(a.el('pet-expression-label').textContent,'НАСТРОЕНИЕ · РАДОСТНОЕ');
 a.click('pet-play');assert.equal(a.el('pet-reaction').textContent,'Ура! Было весело играть вместе.');a.click('pet-play');assert.equal(a.el('pet-expression-label').textContent,'НАСТРОЕНИЕ · В ОТЛИЧНОМ НАСТРОЕНИИ');
 a.click('pet-select-mira');assert.equal(a.el('pet-expression-label').textContent,'НАСТРОЕНИЕ · РАДОСТНОЕ');assert.equal(a.el('pet-reaction').textContent,'Привет! Рада нашей встрече.');
});
test('starting and completing a mini-game preserves an unsaved companion name',()=>{
 const a=setup();a.el('pet-name-input').value='Черновик';a.click('pet-mini-start');assert.equal(a.el('pet-name-input').value,'Черновик');a.click('pet-mini-0');assert.equal(a.el('pet-name-input').value,'Черновик');
});
test('digital apps award once, preserve per-companion progress and reset sequences',()=>{
 const a=setup(),before=a.memory.value;a.click('world-open-gallery');a.click('world-choice-1');assert.equal(a.memory.value,before);a.click('world-choice-0');assert.equal(a.state().xp,10);assert.deepEqual(a.state().worldDone,['gallery']);a.click('world-retry');a.click('world-choice-0');assert.equal(a.state().xp,10);
 a.click('world-open-music');a.click('world-choice-0');a.click('world-choice-2');a.click('world-choice-1');assert.equal(a.state().xp,10);a.click('world-choice-0');a.click('world-choice-1');a.click('world-choice-2');assert.equal(a.state().xp,20);
 a.click('world-open-messages');a.click('world-choice-0');assert.equal(a.state().xp,30);assert.equal(a.el('world-progress').textContent,'3 / 3');
 a.click('pet-select-mira');assert.equal(a.el('world-progress').textContent,'0 / 3');a.click('world-open-gallery');a.click('world-choice-0');assert.equal(JSON.parse(a.memory.getItem('giftos-pet-mira-v1')).xp,10);assert.equal(a.state().xp,30);
 const b=setup(a.memory);assert.equal(b.el('world-progress').textContent,'3 / 3');
});
test('character name editor gives feedback outside the collapsed game prototype',()=>{
 const a=setup();a.el('pet-name-input').value='Новое имя';a.el('pet-name-form').listeners.submit({preventDefault(){}});assert.equal(a.state().name,'Новое имя');assert.match(a.el('pet-profile-message').textContent,/сохранено/);a.click('pet-select-mira');assert.equal(a.el('pet-profile-message').textContent,'');
});
test('collection favorites and card colors persist independently and preserve name drafts',()=>{
 const a=setup();a.el('pet-name-input').value='Черновик';a.click('character-tone-sky');assert.equal(a.state().tone,'sky');assert.equal(a.el('pet-name-input').value,'Черновик');a.click('character-favorite');assert.equal(a.state().favorite,true);assert.equal(a.el('character-favorite')['aria-pressed'],'true');assert.equal(a.el('character-favorite-count').textContent,'1');
 a.el('pet-name-input').value='Луми';a.click('pet-select-mira');assert.equal(a.el('character-favorite')['aria-pressed'],'false');assert.equal(a.el('character-name-lumi').textContent,'Луми');a.click('character-tone-rose');a.click('character-favorite');assert.equal(JSON.parse(a.memory.getItem('giftos-pet-mira-v1')).tone,'rose');assert.equal(a.el('character-favorite-count').textContent,'2');
 a.click('pet-select-lumi');assert.equal(a.el('character-tone-sky')['aria-pressed'],'true');assert.equal(a.el('character-state-mira').textContent,'Всё хорошо · избранное');assert.equal(a.state().tone,'sky');
 const b=setup(a.memory);assert.equal(b.el('character-tone-sky')['aria-pressed'],'true');assert.equal(b.el('character-favorite-count').textContent,'2');
});
test('collection rejects invalid new fields and does not overwrite conflicting state',()=>{
 const a=setup();a.memory.value=JSON.stringify({version:1,name:'Луми',xp:0,energy:100,mood:70,roomItems:[],tone:'nope'});const b=setup(a.memory);assert.equal(b.el('character-favorite').disabled,true);const before=a.memory.value;b.click('character-favorite');assert.equal(a.memory.value,before);
 const c=setup();c.memory.value='external-change';c.click('character-tone-rose');assert.equal(c.memory.value,'external-change');assert.equal(c.el('character-tone-rose').disabled,true);
});
test('backup restores collection fields and legacy backups use safe defaults',async()=>{
 const a=setup();const restored={...backupPet(),tone:'sand',favorite:true};await a.el('pet-backup-file').listeners.change({target:{files:[backupFile('lumi',restored)]}});assert.match(a.el('pet-backup-preview').textContent,/фон Песочный, избранное да/);a.click('pet-backup-restore');assert.equal(a.state().tone,'sand');assert.equal(a.state().favorite,true);
 await a.el('pet-backup-file').listeners.change({target:{files:[backupFile('lumi',backupPet())]}});a.click('pet-backup-restore');assert.equal(a.state().tone,'sage');assert.equal(a.state().favorite,false);
});
function fixedMemoryDeck(count){const cards=Array.from({length:count},(_,i)=>[i,i]).flat();for(let i=cards.length-1;i>0;i--){[cards[i],cards[0]]=[cards[0],cards[i]]}return cards}
test('memory game completes once, records an independent badge and preserves previous progress',()=>{
 const a=setup(undefined,()=>0);a.click('pet-play');a.el('pet-name-input').value='Черновик';a.el('memory-size').value='3';a.click('memory-start');const deck=fixedMemoryDeck(3);
 for(let symbol=0;symbol<3;symbol++){const indexes=deck.map((v,i)=>v===symbol?i:-1).filter(i=>i>=0);a.click(`memory-card-${indexes[0]}`);a.click(`memory-card-${indexes[1]}`)}
 assert.equal(a.state().memoryWins,1);assert.deepEqual(a.state().memoryBadges,[3]);assert.equal(a.state().xp,10);assert.equal(a.state().energy,90);assert.equal(a.el('pet-name-input').value,'Черновик');assert.match(a.el('memory-message').textContent,/новая отметка/);const snapshot=a.memory.value;a.click('memory-card-0');assert.equal(a.memory.value,snapshot);
 a.el('pet-name-input').value='Луми';a.click('pet-select-mira');assert.equal(a.el('memory-wins').textContent,'0');assert.equal(a.el('memory-board').hidden,true);assert.equal(a.state().memoryWins,1);a.click('pet-select-lumi');assert.equal(a.el('memory-wins').textContent,'1');assert.equal(a.el('memory-badge-3')['data-earned'],'true');
});
test('memory game mismatches are locked and switching characters cancels the pending turn',async()=>{
 const a=setup(undefined,()=>0);a.el('memory-size').value='3';a.click('memory-start');const deck=fixedMemoryDeck(3),aIndex=0,bIndex=deck.findIndex(v=>v!==deck[0]);a.click(`memory-card-${aIndex}`);a.click(`memory-card-${bIndex}`);assert.match(a.el('memory-message').textContent,/Не совпало/);assert.equal(a.el('memory-card-2').disabled,true);a.click('pet-select-mira');assert.equal(a.el('memory-board').hidden,true);await new Promise(resolve=>setTimeout(resolve,850));assert.equal(a.el('memory-board').hidden,true);assert.equal(JSON.parse(a.memory.getItem('giftos-pet-mira-v1')).memoryWins,0);
});
test('memory game validates new progress fields and imports older saves safely',async()=>{
 const a=setup();await a.el('pet-backup-file').listeners.change({target:{files:[backupFile('lumi',{...backupPet(),memoryWins:2,memoryBadges:[3,4]})]}});assert.match(a.el('pet-backup-preview').textContent,/игр с парами 2, отметок 2/);a.click('pet-backup-restore');assert.equal(a.state().memoryWins,2);assert.deepEqual(a.state().memoryBadges,[3,4]);
 await a.el('pet-backup-file').listeners.change({target:{files:[backupFile('lumi',{...backupPet(),memoryBadges:[3,3]})]}});assert.equal(a.el('pet-backup-restore').disabled,true);
 await a.el('pet-backup-file').listeners.change({target:{files:[backupFile('lumi',backupPet())]}});a.click('pet-backup-restore');assert.equal(a.state().memoryWins,0);assert.deepEqual(a.state().memoryBadges,[]);
});
test('care declines while away, remains bounded, and feed restarts only recovered clocks',()=>{
 let now=1_000_000_000;const a=setup(undefined,()=>0,()=>now);assert.equal(a.state().energy,100);assert.equal(a.state().mood,70);
 now+=12*60*60*1000;a.handlers.focus();assert.equal(a.state().energy,90);assert.equal(a.state().mood,65);assert.equal(a.el('pet-energy').textContent,'90 / 100');
 a.click('pet-feed');assert.equal(a.state().energy,100);assert.equal(a.state().mood,67);now+=6*60*60*1000;a.docHandlers.visibilitychange();assert.equal(a.state().energy,95);assert.equal(a.state().mood,67);
 now+=100*24*60*60*1000;a.handlers.focus();assert.equal(a.state().energy,20);assert.equal(a.state().mood,20);assert.equal(a.el('pet-xp').textContent,'0');
});
test('each companion has an independent care clock and legacy low stats never increase on their own',()=>{
 let now=2_000_000_000;const a=setup(undefined,()=>0,()=>now);now+=24*60*60*1000;a.click('pet-select-mira');const mira=JSON.parse(a.memory.getItem('giftos-pet-mira-v1'));assert.equal(mira.energy,100);assert.equal(a.state().energy,80);
 now+=12*60*60*1000;a.click('pet-select-lumi');assert.equal(a.state().energy,70);assert.equal(JSON.parse(a.memory.getItem('giftos-pet-mira-v1')).energy,90);a.click('pet-select-mira');assert.equal(JSON.parse(a.memory.getItem('giftos-pet-mira-v1')).energy,90);
 a.memory.value=JSON.stringify({version:1,name:'Луми',xp:0,energy:8,mood:7,careEnergyAt:now-30*24*60*60*1000,careMoodAt:now-30*24*60*60*1000});const b=setup(a.memory,()=>0,()=>now);assert.equal(b.state().energy,8);assert.equal(b.state().mood,7);
});
test('legacy and restored data start care at the present time, clock rollback does not freeze care',async()=>{
 let now=3_000_000_000;const a=setup(undefined,()=>0,()=>now);a.memory.value=JSON.stringify({version:1,name:'Луми',xp:0,energy:80,mood:50});const b=setup(a.memory,()=>0,()=>now);assert.equal(b.state().energy,80);assert.equal(b.state().careEnergyAt,now);
 now-=24*60*60*1000;b.handlers.focus();assert.equal(b.state().careEnergyAt,now);now+=6*60*60*1000;b.handlers.focus();assert.equal(b.state().energy,75);
 await b.el('pet-backup-file').listeners.change({target:{files:[backupFile('lumi',{...backupPet(),careEnergyAt:100,careMoodAt:100})]}});now+=2*24*60*60*1000;b.click('pet-backup-restore');assert.match(b.el('pet-backup-preview').textContent,/изменился/);await b.el('pet-backup-file').listeners.change({target:{files:[backupFile('lumi',{...backupPet(),careEnergyAt:100,careMoodAt:100})]}});b.click('pet-backup-restore');assert.equal(b.state().energy,80);assert.equal(b.state().careEnergyAt,now);assert.equal(b.state().careMoodAt,now);
});
test('care meters display the same values as saved status',()=>{
 const a=setup();assert.equal(a.el('care-energy-meter')['aria-valuenow'],'100');a.click('pet-play');assert.equal(a.el('care-energy-meter')['aria-valuenow'],'90');assert.equal(a.el('care-energy-fill').style.width,'90%');assert.equal(a.el('care-mood-meter')['aria-valuenow'],'80');assert.equal(a.el('care-mood-fill').style.width,'80%');
});


test('care recommendations and character reactions reflect independent saved needs',()=>{
 const a=setup();a.memory.value=JSON.stringify({version:1,name:'Луми',xp:0,energy:20,mood:20});const b=setup(a.memory);
 assert.equal(b.el('pet-wellbeing').textContent,'Нужны отдых и внимание');assert.equal(b.el('pet-rest')['data-recommended'],'true');assert.match(b.el('pet-reaction').textContent,/устал/);
 b.click('pet-rest');assert.equal(b.el('pet-wellbeing').textContent,'Хочется внимания');assert.equal(b.el('pet-play')['data-recommended'],'true');assert.match(b.el('pet-reaction').textContent,/отдохнул/);
 b.click('pet-select-mira');b.click('pet-play');assert.match(b.el('pet-reaction').textContent,/приятно/);b.click('pet-select-lumi');assert.equal(b.el('pet-wellbeing').textContent,'Хочется внимания');
});
test('low energy and full energy actions give honest feedback without changing data',()=>{
 const a=setup();a.memory.value=JSON.stringify({version:1,name:'Луми',xp:0,energy:0,mood:20});const b=setup(a.memory),before=b.memory.value;b.click('pet-play');assert.equal(b.memory.value,before);assert.match(b.el('pet-message').textContent,/минимум 10/);assert.match(b.el('pet-reaction').textContent,/отдохну/);
 const c=setup();const prior=c.memory.value;c.click('pet-rest');assert.equal(c.memory.value,prior);assert.match(c.el('pet-message').textContent,/максимуме/);
});


test('collection projects other characters without changing their saves',()=>{
 let now=2_000_000_000;const a=setup(undefined,undefined,()=>now);a.click('pet-select-mira');a.click('pet-play');a.click('pet-select-lumi');const before=a.memory.getItem('giftos-pet-mira-v1');now+=7*24*60*60*1000;
 a.docHandlers.visibilitychange();assert.equal(a.el('character-state-mira').textContent,'Нужны отдых и внимание');assert.equal(a.memory.getItem('giftos-pet-mira-v1'),before);
 a.click('pet-select-mira');assert.equal(a.el('pet-wellbeing').textContent,'Нужны отдых и внимание');assert.equal(a.state().name,'Луми');assert.equal(JSON.parse(a.memory.getItem('giftos-pet-mira-v1')).energy,20);
});
test('motion can be turned off without altering progress',()=>{
 const a=setup();assert.equal(a.el('pet-motion-toggle')['aria-pressed'],'true');a.click('pet-motion-toggle');assert.equal(a.el('pet-motion-toggle')['aria-pressed'],'false');a.click('pet-play');assert.equal(a.state().xp,10);assert.equal(a.el('pet')['data-care-motion'],'');a.click('pet-motion-toggle');a.click('pet-play');assert.match(a.el('pet')['data-care-motion'],/^play-/);
});
test('room is outside the previous prototype and has its own navigation',()=>{
 const html=fs.readFileSync('legacy.html','utf8');const room=html.indexOf('<section class="pet-room"'),legacy=html.indexOf('<details class="legacy-game">');assert.ok(room>0&&room<legacy);assert.match(html,/<a href="#pet-room">Комната<\/a>/);
});
test('optional history records successful care and unlocks, separately per character',()=>{
 const a=setup();a.click('pet-play');assert.equal(a.state().history?.length||0,0);a.click('pet-history-toggle');a.click('pet-play');a.click('pet-play');assert.deepEqual(a.state().history.map(e=>e.kind),['play','play','unlockPlant']);assert.match(a.el('pet-history-list').textContent,/Открыто растение/);assert.match(a.el('pet-room-progress').textContent,/светильник/);
 a.click('pet-select-mira');assert.equal(a.el('pet-history-toggle')['aria-pressed'],'false');a.click('pet-play');assert.equal(JSON.parse(a.memory.getItem('giftos-pet-mira-v1')).history?.length||0,0);a.click('pet-select-lumi');a.click('pet-history-toggle');a.click('pet-feed');assert.equal(a.state().history.length,3);a.click('pet-history-clear');assert.deepEqual(a.state().history,[]);assert.equal(a.state().xp,30);
});
test('history is bounded, remains on reset, and older backups do not erase it',async()=>{
 const a=setup();a.click('pet-history-toggle');for(let i=0;i<45;i++){a.click('pet-play');a.click('pet-rest')}assert.equal(a.state().history.length,40);const existing=a.state().history;a.click('pet-reset');assert.deepEqual(a.state().history,existing);
 await a.el('pet-backup-file').listeners.change({target:{files:[backupFile('lumi',backupPet())]}});assert.match(a.el('pet-backup-preview').textContent,/история останется без изменений/);a.click('pet-backup-restore');assert.deepEqual(a.state().history,existing);
 const doc={...backupPet(),historyEnabled:true,history:[{kind:'rest',at:1000}]};await a.el('pet-backup-file').listeners.change({target:{files:[backupFile('lumi',doc)]}});a.click('pet-backup-restore');assert.deepEqual(a.state().history,[{kind:'rest',at:1000}]);
});
test('invalid history in a backup or save cannot overwrite data',async()=>{
 const a=setup();const before=a.memory.value;const doc={...backupPet(),history:[{kind:'arbitrary text',at:1000}]};await a.el('pet-backup-file').listeners.change({target:{files:[backupFile('lumi',doc)]}});assert.equal(a.el('pet-backup-restore').disabled,true);assert.equal(a.memory.value,before);
 a.memory.value=JSON.stringify({...backupPet(),history:[{kind:'rest',at:-1}]});const b=setup(a.memory);assert.equal(b.el('pet-history-toggle').disabled,true);
});
test('new room items unlock, install independently and remain in backups',async()=>{
 const a=setup();a.memory.value=JSON.stringify({version:1,name:'Луми',xp:180,energy:80,mood:70,roomItems:['plant']});const b=setup(a.memory);assert.match(b.el('pet-room-progress').textContent,/6 из 6/);
 for(const item of ['pillow','book','blanket']){b.click(`pet-room-select-${item}`);assert.equal(b.el(`pet-room-${item}`).hidden,false)}assert.deepEqual(b.state().roomItems,['plant','pillow','book','blanket']);b.click('pet-room-select-book');assert.deepEqual(b.state().roomItems,['plant','pillow','blanket']);
 const restored={...backupPet('Луми',180),roomItems:['book','blanket']};await b.el('pet-backup-file').listeners.change({target:{files:[backupFile('lumi',restored)]}});b.click('pet-backup-restore');assert.deepEqual(b.state().roomItems,['book','blanket']);
});
test('quiet moment does not change state and respects selection',()=>{
 const a=setup();const before=a.memory.value;a.el('pet-quiet-choice').value='book';a.click('pet-quiet-start');assert.equal(a.memory.value,before);assert.match(a.el('pet-quiet-message').textContent,/книжк/);a.click('pet-select-mira');a.el('pet-quiet-choice').value='window';const mira=a.memory.getItem('giftos-pet-mira-v1');a.click('pet-quiet-start');assert.equal(a.memory.getItem('giftos-pet-mira-v1'),mira);assert.match(a.el('pet-quiet-message').textContent,/вдаль/);
});
test('guide dismissal is local and does not change character data',()=>{
 const a=setup(),before=a.memory.value;a.click('pet-guide-dismiss');assert.equal(a.memory.value,before);assert.equal(a.memory.getItem('giftos-pet-guide-v1'),'done');assert.equal(a.el('pet-introduction').hidden,true);const b=setup(a.memory);assert.equal(b.el('pet-introduction').hidden,true);b.click('pet-guide-show');assert.equal(b.el('pet-introduction').hidden,false);assert.equal(b.el('pet-introduction').open,true);
});


test('room lighting follows the local device hour without changing progress',()=>{
 let now=Date.UTC(2026,11,11,8);const a=setup(undefined,undefined,()=>now);const before=a.memory.value;
 function expected(){const h=Number(new Intl.DateTimeFormat('en-GB',{hour:'2-digit',hourCycle:'h23'}).format(now));return h>=6&&h<12?'morning':h>=12&&h<18?'day':h>=18&&h<23?'evening':'night'}
 assert.equal(a.el('pet-room-scene')['data-day-period'],expected());now+=13*60*60*1000;a.docHandlers.visibilitychange();assert.equal(a.el('pet-room-scene')['data-day-period'],expected());assert.notEqual(a.memory.value,before);
});
test('optional history records newly unlocked room objects',()=>{
 const a=setup();a.memory.value=JSON.stringify({version:1,name:'Луми',xp:110,energy:70,mood:70,historyEnabled:true,history:[]});const b=setup(a.memory);b.click('pet-play');assert.deepEqual(b.state().history.map(e=>e.kind),['play','unlockPillow']);assert.match(b.el('pet-room-progress').textContent,/книга/);
});
test('private rooms save their own objects independently for characters and rooms',()=>{
 const a=setup();a.click('room-own-select-0');assert.deepEqual(a.state().roomItemsByRoom.personal,['lantern']);a.click('room-select-living');assert.deepEqual(a.state().roomItemsByRoom.living,[]);a.click('room-own-select-1');assert.deepEqual(a.state().roomItemsByRoom.living,['cushion']);a.click('room-select-personal');assert.equal(a.el('room-own-item-0').hidden,false);assert.equal(a.el('room-own-item-1').hidden,true);
 a.click('pet-select-mira');assert.match(a.el('room-select-personal').textContent,/Кухня/);a.click('room-own-select-0');assert.deepEqual(JSON.parse(a.memory.getItem('giftos-pet-mira-v1')).roomItemsByRoom.personal,['teapot']);a.click('pet-select-lumi');assert.deepEqual(a.state().roomItemsByRoom.personal,['lantern']);assert.deepEqual(a.state().roomItemsByRoom.living,['cushion']);
});
test('old rooms stay available and old backups preserve new room belongings',async()=>{
 const a=setup();a.memory.value=JSON.stringify({version:1,name:'Луми',xp:30,energy:80,mood:70,roomItems:['plant']});const b=setup(a.memory);assert.equal(b.el('room-select-legacy')['aria-pressed'],'true');assert.equal(b.el('pet-room-plant').hidden,false);b.click('room-select-personal');b.click('room-own-select-0');const rooms=b.state().roomItemsByRoom;
 await b.el('pet-backup-file').listeners.change({target:{files:[backupFile('lumi',backupPet())]}});assert.match(b.el('pet-backup-preview').textContent,/новые комнаты останутся без изменений/);b.click('pet-backup-restore');assert.deepEqual(b.state().roomItemsByRoom,rooms);b.click('room-select-legacy');assert.equal(b.el('pet-room-plant').hidden,false);
});
test('room backups validate ownership and safely restore room items',async()=>{
 const a=setup();a.click('pet-select-mira');const bad={...backupPet('Мира',30),roomSelection:'personal',roomItemsByRoom:{personal:['bear'],living:[]}};await a.el('pet-backup-file').listeners.change({target:{files:[backupFile('mira',bad)]}});assert.equal(a.el('pet-backup-restore').disabled,true);
 const good={...backupPet('Мира',30),roomSelection:'living',roomItemsByRoom:{personal:['teapot'],living:['vase']}};await a.el('pet-backup-file').listeners.change({target:{files:[backupFile('mira',good)]}});a.click('pet-backup-restore');assert.deepEqual(JSON.parse(a.memory.getItem('giftos-pet-mira-v1')).roomItemsByRoom,{personal:['teapot'],living:['vase']});assert.equal(a.el('room-select-living')['aria-pressed'],'true');
});
test('cross-tab room conflict blocks changes rather than overwriting a different save',()=>{
 const a=setup();const external=JSON.stringify({...a.state(),roomItemsByRoom:{personal:['cushion'],living:[]}});a.memory.value=external;a.click('room-own-select-0');assert.equal(a.memory.value,external);assert.equal(a.el('room-own-select-0').disabled,true);
});

test('atmosphere is independent, persistent and protected from conflicting saves',()=>{
 const a=setup();a.click('atmosphere-weather-rain');a.click('atmosphere-season-winter');assert.equal(a.state().weather,'rain');assert.equal(a.state().season,'winter');assert.equal(a.el('pet-room-scene')['data-weather'],'rain');assert.equal(a.el('pet-room-scene')['data-season'],'winter');
 a.click('pet-select-mira');a.click('atmosphere-weather-snow');assert.equal(JSON.parse(a.memory.getItem('giftos-pet-mira-v1')).weather,'snow');assert.equal(a.state().weather,'rain');a.click('pet-select-lumi');assert.equal(a.el('pet-room-scene')['data-season'],'winter');
 const b=setup(a.memory);assert.equal(b.el('pet-room-scene')['data-weather'],'rain');b.memory.value='changed in another tab';b.click('atmosphere-weather-clear');assert.equal(b.memory.value,'changed in another tab');assert.equal(b.el('atmosphere-weather-clear').disabled,true);
});
test('invalid atmosphere is never overwritten',()=>{
 const a=setup();a.click('pet-play');const bad={...a.state(),weather:'storm'};a.memory.value=JSON.stringify(bad);const b=setup(a.memory);assert.equal(b.el('atmosphere-weather-clear').disabled,true);b.click('atmosphere-weather-snow');assert.equal(a.memory.value,JSON.stringify(bad));
});

test('room interactions are gentle, specific to the character and do not change progress',()=>{
 const a=setup();a.click('pet-play');const before=a.memory.value;a.click('scene-hello');assert.match(a.el('room-reaction').textContent,/рядом/);assert.equal(a.memory.value,before);
 a.click('room-own-select-0');const equipped=a.memory.value;a.click('scene-item-0');assert.match(a.el('room-reaction').textContent,/огонёк/);assert.equal(a.memory.value,equipped);
 a.click('room-own-select-0');const reaction=a.el('room-reaction').textContent;a.click('scene-item-0');assert.equal(a.el('room-reaction').textContent,reaction);
 a.click('pet-select-mira');a.click('room-own-select-0');const mira=a.memory.getItem('giftos-pet-mira-v1');a.click('scene-item-0');assert.match(a.el('room-reaction').textContent,/чай/);assert.equal(a.memory.getItem('giftos-pet-mira-v1'),mira);
});

test('gentle attention changes only mood, records optionally and respects conflicts',()=>{
 const a=setup();a.click('pet-history-toggle');const energy=a.el('pet-energy').textContent;a.click('scene-pet');assert.equal(a.state().mood,73);assert.equal(a.el('pet-energy').textContent,energy);assert.equal(a.state().history.at(-1).kind,'pet');const b=setup(a.memory);assert.equal(b.el('pet-mood').textContent,'73 / 100');b.memory.value='another-tab';b.click('scene-pet');assert.equal(b.memory.value,'another-tab');assert.equal(b.el('pet-play').disabled,true);
});

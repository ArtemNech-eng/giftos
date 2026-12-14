// Independent local-only prototype: no purchases, AI, server clocks or participant accounts.
(() => {
 const companions={lumi:{key:'giftos-pet-v1',name:'Луми',image:'assets/pet-companion-cutout.webp?v=1',alt:'Маленький фантастический питомец с зелёными ушками'},mira:{key:'giftos-pet-mira-v1',name:'Мира',image:'assets/pet-companion-second-cutout.webp?v=1',alt:'Стилизованная спутница с длинными тёмными волосами'},soli:{key:'giftos-pet-soli-v1',name:'Солли',image:'assets/pet-companion-third-cutout.webp?v=1',alt:'Стилизованная светловолосая спутница в розовой юбке'}};
 let selected='lumi',key=companions.lumi.key;const fresh=()=>({version:1,name:companions[selected].name,xp:0,energy:100,mood:70,roomItems:[],emotion:'smile',worldDone:[],tone:'sage',favorite:false,roomSelection:'personal',weather:'clear',season:'auto',roomItemsByRoom:{personal:[],living:[]},memoryWins:0,memoryBadges:[],careEnergyAt:Date.now(),careMoodAt:Date.now()});
 const byId=id=>document.getElementById(id),message=byId('pet-message');
 let pet,raw,blocked=false,round=null,backupCandidate=null,backupSequence=0,memory=null,memoryTimer=null,careNeedsInit=false,careError=false;
 const roomLevels={plant:2,lamp:3,rug:4,pillow:5,book:6,blanket:7},roomNames={plant:'Растение',lamp:'Светильник',rug:'Коврик',pillow:'Подушка',book:'Книга',blanket:'Плед'},roomVerbs={plant:['появилось','убрано'],lamp:['появился','убран'],rug:['появился','убран'],pillow:['появилась','убрана'],book:['появилась','убрана'],blanket:['появился','убран']};
 const roomActions={plant:{icon:'✿',object:'растение'},lamp:{icon:'✦',object:'светильник'},rug:{icon:'◉',object:'коврик'},pillow:{icon:'◇',object:'подушку'},book:{icon:'◇',object:'книгу'},blanket:{icon:'✦',object:'плед'}};
 const rooms={
  lumi:{personal:{title:'Уютный уголок',image:'assets/lumi-nook.webp',description:'Тихое место Луми для отдыха и неспешных открытий.'},living:{title:'Зал Луми',image:'assets/emograd-cinema-room.webp',description:'Личный зал Луми, где можно провести время вместе.'},items:[{id:'lantern',name:'Фонарик',object:'фонарик',image:'assets/item-lumi-lantern.webp'},{id:'cushion',name:'Подушка',object:'подушку',image:'assets/room-pillow.webp'}]},
  mira:{personal:{title:'Кухня Миры',image:'assets/mira-kitchen.webp',description:'Светлая кухня Миры для уютных встреч.'},living:{title:'Зал Миры',image:'assets/mira-living.webp',description:'Личный зал Миры для спокойного отдыха.'},items:[{id:'teapot',name:'Чайник',object:'чайник',image:'assets/item-mira-kettle.webp'},{id:'vase',name:'Ваза с цветами',object:'вазу с цветами',image:'assets/item-mira-vase.webp'}]},
  soli:{personal:{title:'Детская Солли',image:'assets/soli-nursery.webp',description:'Детская Солли для игр и спокойных историй.'},living:{title:'Зал Солли',image:'assets/soli-living.webp',description:'Личный зал Солли для встреч и отдыха.'},items:[{id:'bear',name:'Мишка',object:'мишку',image:'assets/item-soli-bear.webp'},{id:'star',name:'Подушка-звезда',object:'подушку-звезду',image:'assets/item-soli-pillow.webp'}]}
 };
 const historyLabels={pet:'Ласковый момент',play:'Поиграли вместе',feed:'Угостили персонажа',rest:'Отдохнули',unlockPlant:'Открыто растение',unlockLamp:'Открыт светильник',unlockRug:'Открыт коврик',unlockPillow:'Открыта подушка',unlockBook:'Открыта книга',unlockBlanket:'Открыт плед'};
 const personalities={lumi:'Любит уют и неспешные открытия.',mira:'Ценит спокойствие и тёплые моменты.',soli:'Любит радостные игры и яркое настроение.'};
 const quietReactions={lumi:{book:'Какая интересная книжка! Давай посмотрим вместе.',window:'Как спокойно смотреть вдаль вместе.',breathe:'Здесь так уютно. Просто побудем рядом.'},mira:{book:'Давай немного полистаем книгу вместе.',window:'Приятно ненадолго остановиться и посмотреть вдаль.',breathe:'Спокойный момент вдвоём — это приятно.'},soli:{book:'Интересно, какая история нас ждёт?',window:'Какой красивый вид! Давай немного посмотрим.',breathe:'Отдохнём немного, а потом решим, что делать дальше.'}};
 const roomReactions={lumi:{play:'После игры здесь особенно уютно.',feed:'Спасибо за угощение! Отдохну в своём уголке.',rest:'Как хорошо немного отдохнуть в комнате.'},mira:{play:'После игры приятно провести время в уютной комнате.',feed:'Спасибо за заботу. Здесь так спокойно.',rest:'Немного отдыха в комнате — то, что нужно.'},soli:{play:'После весёлой игры отдохну в своём уголке!',feed:'Спасибо! В комнате стало ещё уютнее.',rest:'Отдых в комнате помогает набраться сил!'}};
 const emotions={smile:'Радость',wow:'Удивление',calm:'Спокойствие',spark:'Вдохновение'};
 const tones={sage:'Шалфей',sand:'Песочный',sky:'Небесный',rose:'Пудровый'};
 // Phrases are authored locally; they do not generate or store conversation.
 const voices={
  lumi:{hello:'Привет! Здорово, что мы вместе.',back:'С возвращением! Давай побудем вместе.',play:'Ура! Было весело играть вместе.',feed:'Спасибо за угощение! Очень вкусно.',rest:'Я отдохнул. Спасибо за заботу!',tired:'Я немного устал. Можно отдохнуть?',quiet:'Мне хочется немного внимания.',full:'Спасибо! Я уже полон сил.',low:'Сначала немного отдохну, а потом поиграем.'},
  mira:{hello:'Привет! Рада нашей встрече.',back:'С возвращением. Как хорошо тебя видеть!',play:'Спасибо за игру, мне было приятно.',feed:'Спасибо, это было очень кстати.',rest:'Я отдохнула и набралась сил.',tired:'Кажется, мне пора немного отдохнуть.',quiet:'Давай проведём немного времени вместе?',full:'Спасибо за заботу, я уже отдохнула.',low:'Давай сначала отдохнём, а потом поиграем.'},
  soli:{hello:'Привет! Сегодня будет хороший день.',back:'С возвращением! Я рада тебя видеть.',play:'Как здорово получилось! Сыграем ещё?',feed:'Как вкусно, спасибо тебе!',rest:'Теперь я отдохнула и полна сил!',tired:'Немного устала. Пора передохнуть.',quiet:'Давай добавим этому дню радости?',full:'Спасибо! У меня уже много сил.',low:'Сначала передохнём, а потом обязательно поиграем.'}
 };
 function wellbeing(petState=pet){const pet=petState;if(pet.energy<=35&&pet.mood<=35)return {label:'Нужны отдых и внимание',note:'Сначала помогите восстановить энергию, затем можно поиграть.',action:'pet-rest',phrase:'tired'};if(pet.energy<=35)return {label:'Пора отдохнуть',note:'Отдых или угощение помогут восстановить энергию.',action:'pet-rest',phrase:'tired'};if(pet.mood<=35)return {label:'Хочется внимания',note:pet.energy<10?'Сначала восстановите энергию, чтобы можно было поиграть.':'Игра поможет поднять настроение.',action:pet.energy<10?'pet-rest':'pet-play',phrase:'quiet'};return {label:'Всё хорошо',note:'Энергии и настроения достаточно. Проводите время вместе, когда захотите.',action:null,phrase:null}}
 // The same lazy calculation powers both the selected character and previews.
 function projectedCare(p,now=Date.now()){
  if(p.careEnergyAt===undefined||p.careMoodAt===undefined)return {energy:p.energy,mood:p.mood,energyAt:now,moodAt:now};
  const energyInterval=6*60*60*1000,moodInterval=12*60*60*1000;
  let energyAt=Math.min(p.careEnergyAt,now),moodAt=Math.min(p.careMoodAt,now);
  const energySteps=Math.floor((now-energyAt)/energyInterval),moodSteps=Math.floor((now-moodAt)/moodInterval);
  energyAt+=energySteps*energyInterval;moodAt+=moodSteps*moodInterval;
  return {energy:Math.max(Math.min(p.energy,20),p.energy-energySteps*5),mood:Math.max(Math.min(p.mood,20),p.mood-moodSteps*5),energyAt,moodAt};
 }
 const motionPreference=typeof window.matchMedia==='function'?window.matchMedia('(prefers-reduced-motion: reduce)'):null;let motionChoice=true,motionEnabled=!motionPreference?.matches,motionPhase=0,motionTimer=null;
 function updateMotion(){byId('pet-motion-toggle').disabled=Boolean(motionPreference?.matches);byId('pet-motion-toggle').setAttribute('aria-pressed',String(motionEnabled));byId('pet-motion-toggle').textContent=motionPreference?.matches?'Движение отключено настройками устройства':`Движение: ${motionEnabled?'включено':'выключено'}`;byId('pet').setAttribute('data-motion',motionEnabled?'on':'off')}
 function animateCare(action){byId('room-reaction').textContent=roomReactions[selected][action];if(!motionEnabled)return;if(motionTimer!==null)clearTimeout(motionTimer);motionPhase=1-motionPhase;byId('pet').setAttribute('data-care-motion',`${action}-${motionPhase}`);motionTimer=setTimeout(()=>{byId('pet').setAttribute('data-care-motion','');motionTimer=null},1200)}
 function greet(returning=false){if(blocked||careError){setReaction('Не удалось открыть сохранение. Проверьте сообщение в разделе ухода.');return}const state=wellbeing();setReaction(state.phrase?voices[selected][state.phrase]:voices[selected][returning?'back':'hello'])}

 function valid(p,companion=selected){
  if(!(p&&p.version===1&&typeof p.name==='string'&&p.name.trim()===p.name&&p.name.length>=1&&p.name.length<=24&&Number.isInteger(p.xp)&&p.xp>=0&&p.xp<=270&&p.xp%10===0&&Number.isInteger(p.energy)&&p.energy>=0&&p.energy<=100&&Number.isInteger(p.mood)&&p.mood>=0&&p.mood<=100))return false;
  if(p.weather!==undefined&&!['clear','rain','snow'].includes(p.weather))return false;
  if(p.season!==undefined&&!['auto','spring','summer','autumn','winter'].includes(p.season))return false;
  if(p.roomSelection!==undefined&&!['personal','living','legacy'].includes(p.roomSelection))return false;
  if(p.roomItemsByRoom!==undefined){const r=p.roomItemsByRoom,allowed=rooms[companion]?.items.map(item=>item.id);if(!r||typeof r!=='object'||Array.isArray(r)||Object.keys(r).some(k=>!['personal','living'].includes(k))||!allowed)return false;for(const room of ['personal','living']){const items=r[room];if(!Array.isArray(items)||new Set(items).size!==items.length||items.some(id=>!allowed.includes(id)))return false}}
  if(p.historyEnabled!==undefined&&typeof p.historyEnabled!=='boolean')return false;
  if(p.history!==undefined&&(!Array.isArray(p.history)||p.history.length>40||p.history.some(e=>!e||typeof e!=='object'||!Object.hasOwn(historyLabels,e.kind)||!Number.isSafeInteger(e.at)||e.at<0||e.at>8640000000000000)))return false;
  if((p.careEnergyAt===undefined)!==(p.careMoodAt===undefined))return false;
  if(p.careEnergyAt!==undefined&&(!Number.isSafeInteger(p.careEnergyAt)||p.careEnergyAt<0||!Number.isSafeInteger(p.careMoodAt)||p.careMoodAt<0))return false;
  if(p.memoryWins!==undefined&&(!Number.isInteger(p.memoryWins)||p.memoryWins<0||p.memoryWins>9999))return false;
  if(p.memoryBadges!==undefined&&(!Array.isArray(p.memoryBadges)||new Set(p.memoryBadges).size!==p.memoryBadges.length||p.memoryBadges.some(v=>![3,4,6].includes(v))))return false;
  if(p.tone!==undefined&&(typeof p.tone!=='string'||!Object.hasOwn(tones,p.tone)))return false;
  if(p.favorite!==undefined&&typeof p.favorite!=='boolean')return false;
  if(p.emotion!==undefined&&(typeof p.emotion!=='string'||!Object.hasOwn(emotions,p.emotion)))return false;
  if(p.worldDone!==undefined&&(!Array.isArray(p.worldDone)||new Set(p.worldDone).size!==p.worldDone.length||p.worldDone.some(id=>!['gallery','music','messages'].includes(id))))return false;
  if(p.roomItem!==undefined&&p.roomItems!==undefined)return false;
  if(p.roomItem!==undefined&&p.roomItem!=='none'&&!(p.roomItem==='plant'&&p.xp>=30))return false;
  if(p.roomItems!==undefined&&(!Array.isArray(p.roomItems)||new Set(p.roomItems).size!==p.roomItems.length||p.roomItems.some(item=>typeof item!=='string'||!Object.hasOwn(roomLevels,item)||p.xp<(roomLevels[item]-1)*30)))return false;
  return true;
 }
 function canonical(p){return {version:1,name:p.name,xp:p.xp,energy:p.energy,mood:p.mood,roomItems:p.roomItems===undefined?(p.roomItem==='plant'?['plant']:[]):[...p.roomItems],emotion:p.emotion||'smile',worldDone:p.worldDone===undefined?[]:[...p.worldDone],tone:p.tone||'sage',favorite:p.favorite===true,roomSelection:p.roomSelection||'legacy',weather:p.weather||'clear',season:p.season||'auto',roomItemsByRoom:p.roomItemsByRoom?{personal:[...p.roomItemsByRoom.personal],living:[...p.roomItemsByRoom.living]}:{personal:[],living:[]},historyEnabled:p.historyEnabled===true,history:p.history===undefined?[]:p.history.map(e=>({kind:e.kind,at:e.at})),memoryWins:p.memoryWins||0,memoryBadges:p.memoryBadges===undefined?[]:[...p.memoryBadges],careEnergyAt:p.careEnergyAt===undefined?Date.now():p.careEnergyAt,careMoodAt:p.careMoodAt===undefined?Date.now():p.careMoodAt}}
 function load(){blocked=false;careNeedsInit=false;careError=false;try{raw=localStorage.getItem(key);pet=raw===null?fresh():JSON.parse(raw);if(!valid(pet))throw Error('invalid');careNeedsInit=raw===null||pet.careEnergyAt===undefined;pet=canonical(pet);message.textContent=''}catch{blocked=true;pet=fresh();message.textContent='Не удалось прочитать сохранение спутника. Оно не перезаписано; действия недоступны.'}}
 const lvl=()=>Math.min(10,Math.floor(pet.xp/30)+1);
 function moodAppearance(value){if(value>=85)return {symbol:'✦',label:'В ОТЛИЧНОМ НАСТРОЕНИИ'};if(value>=60)return {symbol:'☺',label:'РАДОСТНОЕ'};if(value>=30)return {symbol:'◡',label:'СПОКОЙНОЕ'};return {symbol:'☁',label:'ТИХОЕ'}}
 function setReaction(text){byId('pet-reaction').textContent=text;byId('care-reaction').textContent=text}
 function renderKeepingNameDraft(){const draft=byId('pet-name-input').value;render();byId('pet-name-input').value=draft}

 function render(){
  const level=lvl(),progress=level===10?30:pet.xp%30;
  byId('world-progress').textContent=`${pet.worldDone.length} / 3`;byId('world-companion').src=companions[selected].image;for(const id of ['gallery','music','messages'])byId(`world-${id}-status`).textContent=pet.worldDone.includes(id)?'✓ Восстановлено':({gallery:'Восстановить снимок',music:'Вернуть мелодию',messages:'Поддержать друга'})[id];
  const image=byId('pet-portrait-image');image.src=companions[selected].image;image.alt=companions[selected].alt;for(const id of Object.keys(companions))byId(`pet-select-${id}`).setAttribute('aria-pressed',String(id===selected));
  let favoriteCount=0,collectionReadable=true;
  for(const id of Object.keys(companions)){
   let entry=null;try{if(id===selected){if(blocked)throw Error('blocked');entry=pet}else{const saved=localStorage.getItem(companions[id].key);if(saved!==null){entry=JSON.parse(saved);if(!valid(entry,id))throw Error('invalid')}}}catch{collectionReadable=false;byId(`character-state-${id}`).textContent='Сохранение недоступно';byId(`character-name-${id}`).textContent=companions[id].name;continue}
   byId(`character-name-${id}`).textContent=entry?.name||companions[id].name;const state=entry?wellbeing(projectedCare(entry)).label:'Новый персонаж';byId(`character-state-${id}`).textContent=state+(entry?.favorite?' · избранное':'');if(entry?.favorite)favoriteCount++;
  }
  byId('character-favorite-count').textContent=collectionReadable?String(favoriteCount):'—';
  byId('character-favorite').disabled=blocked;byId('character-favorite').setAttribute('aria-pressed',String(pet.favorite));byId('character-favorite').textContent=pet.favorite?'♥ В избранном':'♡ Добавить в избранное';
  byId('pet').setAttribute('data-tone',pet.tone);for(const tone of Object.keys(tones)){byId(`character-tone-${tone}`).disabled=blocked;byId(`character-tone-${tone}`).setAttribute('aria-pressed',String(pet.tone===tone))}
  byId('pet-identity-name').textContent=`${pet.name} · уровень ${level}`;byId('pet-identity-details').textContent=personalities[selected];byId('pet-personality').textContent=personalities[selected];byId('pet-name-heading').textContent=pet.name;byId('pet-name-input').value=pet.name;byId('pet-level').textContent=`Уровень ${level}`;
  byId('pet-level-note').textContent=level===10?'Максимальный уровень в прототипе. Можно продолжать играть.':`До следующего уровня: ${progress} из 30 опыта`;
  const hour=Number(new Intl.DateTimeFormat('en-GB',{hour:'2-digit',hourCycle:'h23'}).format(Date.now()));const period=hour>=6&&hour<12?'morning':hour>=12&&hour<18?'day':hour>=18&&hour<23?'evening':'night';byId('pet-room-scene').setAttribute('data-day-period',period);byId('pet-day-greeting').textContent=({morning:'Доброе утро. Пусть день начнётся спокойно.',day:'Добрый день. Уютная минутка вместе.',evening:'Добрый вечер. В комнате становится уютнее.',night:'Доброй ночи. Здесь можно немного отдохнуть.'})[period];
  const month=Number(new Intl.DateTimeFormat('en-GB',{month:'numeric'}).format(Date.now()));const season=pet.season==='auto'?(month===12||month<=2?'winter':month<=5?'spring':month<=8?'summer':'autumn'):pet.season;
  byId('pet-room-scene').setAttribute('data-season',season);byId('pet-room-scene').setAttribute('data-season-choice',pet.season);byId('pet-room-scene').setAttribute('data-weather',pet.weather);
  for(const id of ['clear','rain','snow']){const button=byId(`atmosphere-weather-${id}`);button.disabled=blocked;button.setAttribute('aria-pressed',String(pet.weather===id))}
  for(const id of ['auto','spring','summer','autumn','winter']){const button=byId(`atmosphere-season-${id}`);button.disabled=blocked;button.setAttribute('aria-pressed',String(pet.season===id))}
  const room=pet.roomSelection,legacy=room==='legacy',roomConfig=rooms[selected],equipped=legacy?pet.roomItems:pet.roomItemsByRoom[room];byId('pet-room-character').src=companions[selected].image;
  for(const id of ['personal','living','legacy']){const button=byId(`room-select-${id}`);button.disabled=blocked;button.setAttribute('aria-pressed',String(id===room));button.textContent=id==='legacy'?'Прежняя комната':roomConfig[id].title}
  byId('pet-room-scene').style.backgroundImage=`url("${legacy?'assets/emograd-cinema-room.webp':roomConfig[room].image}")`;byId('room-description').textContent=legacy?'Прежняя комната и её предметы сохранены отдельно для этого персонажа.':roomConfig[room].description;byId('quiet-main-option').textContent=!legacy&&room==='personal'&&selected==='mira'?'Устроить чаепитие':!legacy&&room==='personal'&&selected==='soli'?'Поиграть с мишкой':'Посмотреть книжку';
  byId('legacy-room-controls').hidden=!legacy;byId('room-own-options').hidden=legacy;
  for(let i=0;i<2;i++){const item=roomConfig.items[i],active=!legacy&&equipped.includes(item.id),image=byId(`room-own-item-${i}`),button=byId(`room-own-select-${i}`);image.src=item.image;image.hidden=!active;button.disabled=blocked;button.textContent=`${active?'Убрать':'Поставить'} ${item.object}`;button.setAttribute('aria-pressed',String(active));button.setAttribute('aria-label',`${active?'Убрать':'Поставить'} ${item.object}`)}
  for(const item of Object.keys(roomLevels)){const active=legacy&&pet.roomItems.includes(item),unlocked=level>=roomLevels[item],button=byId(`pet-room-select-${item}`),action=roomActions[item];byId(`pet-room-${item}`).hidden=!active;button.disabled=blocked||!unlocked;button.setAttribute('aria-pressed',String(active));button.textContent=unlocked?`${action.icon} ${active?'Убрать':'Поставить'} ${action.object}`:`${action.icon} ${roomNames[item]} · ур. ${roomLevels[item]}`;button.setAttribute('aria-label',unlocked?`${active?'Убрать':'Поставить'} ${action.object}`:`${roomNames[item]} откроется на уровне ${roomLevels[item]}`)}
  const names=legacy?equipped.map(item=>roomNames[item].toLocaleLowerCase('ru-RU')):equipped.map(id=>roomConfig.items.find(item=>item.id===id).name.toLocaleLowerCase('ru-RU'));byId('pet-room-scene-label').textContent=names.length?`В комнате: ${names.join(', ')}`:'В этой комнате пока нет установленных вещей';
  const nextRoom=Object.keys(roomLevels).find(item=>level<roomLevels[item]);byId('pet-room-progress').textContent=`Открыто ${Object.keys(roomLevels).filter(item=>level>=roomLevels[item]).length} из ${Object.keys(roomLevels).length}. `+(nextRoom?`Далее: ${roomNames[nextRoom].toLocaleLowerCase('ru-RU')} на уровне ${roomLevels[nextRoom]}.`:'Все предметы открыты.');
  byId('pet-room-unlock').textContent='Предметы открываются постепенно с уровнями. Нажмите на открытый предмет, чтобы поставить или убрать его отдельно.';
  byId('pet-room-none').disabled=blocked||!pet.roomItems.length;byId('pet-quiet-start').disabled=blocked;byId('pet-quiet-choice').disabled=blocked;
  for(const emotion of Object.keys(emotions)){const button=byId(`pet-emotion-${emotion}`);button.disabled=blocked;button.setAttribute('aria-pressed',String(pet.emotion===emotion))}
  const emotionSymbols={smile:'☺',wow:'☉',calm:'◡',spark:'✦'};byId('pet-portrait-emotion').textContent=emotionSymbols[pet.emotion];byId('pet-portrait-emotion').setAttribute('aria-label',`Выбранная эмоция: ${emotions[pet.emotion]}`);byId('pet-portrait-emotion').setAttribute('data-emotion',pet.emotion);
  const mood=moodAppearance(pet.mood);byId('pet-expression-icon').textContent=mood.symbol;byId('pet-expression-label').textContent=`НАСТРОЕНИЕ · ${mood.label}`;
  const state=wellbeing();byId('pet-wellbeing').textContent=blocked||careError?'Состояние недоступно':state.label;byId('care-time-note').textContent=blocked||careError?'Не удалось безопасно сохранить состояние. Проверьте сообщение ниже.':state.note;for(const id of ['pet-play','pet-feed','pet-rest'])byId(id).setAttribute('data-recommended',String(!blocked&&!careError&&state.action===id));
  byId('pet-xp').textContent=String(pet.xp);byId('pet-energy').textContent=`${pet.energy} / 100`;byId('pet-mood').textContent=`${pet.mood} / 100`;
  for(const [kind,value] of [['energy',pet.energy],['mood',pet.mood]]){byId(`care-${kind}-fill`).style.width=`${value}%`;byId(`care-${kind}-meter`).setAttribute('aria-valuenow',String(value))}
  byId('pet-xp-fill').style.width=`${progress/30*100}%`;byId('pet-xp-track').setAttribute('aria-valuenow',String(progress));
  for(const id of ['pet-play','pet-feed','pet-rest','pet-reset'])byId(id).disabled=blocked;
  byId('pet-name-input').disabled=blocked;byId('pet-name-form').querySelector('button').disabled=blocked;if(blocked)byId('pet-profile-message').textContent=message.textContent;
  byId('pet-backup-download').disabled=blocked;byId('pet-backup-file').disabled=blocked;if(blocked)byId('pet-backup-restore').disabled=true;
  renderHistory();renderMemory();
  byId('pet-mini-start').disabled=blocked||round!==null;for(let i=0;i<3;i++)byId(`pet-mini-${i}`).disabled=blocked||round===null;
 }
 function persist(next,notice){
  if(blocked)return false;
  try{
   if(localStorage.getItem(key)!==raw){blocked=true;message.textContent='Сохранение изменилось в другой вкладке. Обновите страницу, чтобы не перезаписать прогресс.';render();return false}
   const draft=byId('pet-name-input').value,preserveDraft=draft!==pet.name&&next.name===pet.name;const updated=JSON.stringify(next);localStorage.setItem(key,updated);raw=updated;pet=next;render();if(preserveDraft)byId('pet-name-input').value=draft;message.textContent=notice;return true;
  }catch{message.textContent='Не удалось сохранить изменения в браузере. Действие не применено.';return false}
 }
 function renderHistory(){
  const enabled=pet.historyEnabled===true,events=pet.history||[];byId('pet-history-toggle').disabled=blocked;byId('pet-history-toggle').setAttribute('aria-pressed',String(enabled));byId('pet-history-toggle').textContent=enabled?'Приостановить запись':'Включить запись';byId('pet-history-clear').disabled=blocked||!events.length;
  byId('pet-history-status').textContent=blocked?'История недоступна: сохранение не прочитано.':enabled?'Запись включена.':'Запись выключена.';
  byId('pet-history-list').textContent=events.length?events.slice().reverse().map(e=>`${new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium',timeStyle:'short'}).format(e.at)} · ${historyLabels[e.kind]}`).join('\n'):'Пока нет сохранённых событий.';
 }
 function persistEvent(next,notice,kind){
  if(pet.historyEnabled){const events=[{kind,at:Date.now()}];const before=lvl(),after=Math.min(10,Math.floor(next.xp/30)+1);for(const [item,threshold] of Object.entries(roomLevels))if(before<threshold&&after>=threshold)events.push({kind:{plant:'unlockPlant',lamp:'unlockLamp',rug:'unlockRug',pillow:'unlockPillow',book:'unlockBook',blanket:'unlockBlanket'}[item],at:Date.now()});next={...next,history:[...(pet.history||[]),...events].slice(-40)}}return persist(next,notice);
 }
 byId('pet-history-toggle').addEventListener('click',()=>{if(!blocked)persist({...pet,historyEnabled:!pet.historyEnabled},'Настройка истории сохранена.');});
 byId('pet-history-clear').addEventListener('click',()=>{if(!blocked&&pet.history?.length&&confirm('Очистить историю встреч только этого персонажа? Прогресс и другие персонажи не изменятся.'))persist({...pet,history:[]},'История встреч очищена.');});
 // Time is calculated lazily from the device clock. Legacy saves start now, not retroactively.
 function syncCare(){
  if(blocked)return false;const {energy,mood,energyAt,moodAt}=projectedCare(pet);
  if(!careNeedsInit&&energy===pet.energy&&mood===pet.mood&&energyAt===pet.careEnergyAt&&moodAt===pet.careMoodAt)return true;
  careError=false;const ok=persist({...pet,energy,mood,careEnergyAt:energyAt,careMoodAt:moodAt},'Состояние обновлено в этом браузере.');if(ok){careNeedsInit=false;message.textContent=''}else{careError=true;renderKeepingNameDraft();byId('care-time-note').textContent=message.textContent}return ok;
 }
 const memorySymbols=[{icon:'✿',name:'цветок'},{icon:'☀',name:'солнце'},{icon:'☾',name:'луна'},{icon:'◆',name:'ромб'},{icon:'♫',name:'нота'},{icon:'❖',name:'узор'}];
 function renderMemory(){
  byId('memory-character').src=companions[selected].image;byId('memory-character-name').textContent=pet.name;byId('memory-wins').textContent=String(pet.memoryWins);for(const n of [3,4,6]){const b=byId(`memory-badge-${n}`);b.setAttribute('data-earned',String(pet.memoryBadges.includes(n)));b.setAttribute('aria-label',`Пар: ${n}. ${pet.memoryBadges.includes(n)?'отметка получена':'ещё не пройдено'}`)}
  byId('memory-start').disabled=blocked;byId('memory-size').disabled=blocked;byId('memory-board').hidden=!memory;
  for(let i=0;i<12;i++){const b=byId(`memory-card-${i}`),card=memory?.cards[i];b.hidden=!card;if(!card){b.disabled=true;continue}const shown=card.matched||memory.open.includes(i);b.textContent=shown?memorySymbols[card.symbol].icon:'?';b.disabled=blocked||memory.finished||card.matched||memory.locked;b.setAttribute('data-state',card.matched?'matched':shown?'open':'closed');b.setAttribute('aria-label',`Карточка ${i+1}: ${shown?memorySymbols[card.symbol].name:'закрыта'}${card.matched?', пара найдена':''}`)}
 }
 function clearMemory(note='Выберите сложность и начните игру.'){if(memoryTimer!==null){clearTimeout(memoryTimer);memoryTimer=null}memory=null;byId('memory-start').textContent='Начать игру';byId('memory-message').textContent=note;renderMemory()}
 if(motionPreference?.addEventListener)motionPreference.addEventListener('change',e=>{motionEnabled=motionChoice&&!e.matches;byId('pet').setAttribute('data-care-motion','');updateMotion()});
 updateMotion();byId('pet-motion-toggle').addEventListener('click',()=>{if(motionPreference?.matches)return;motionChoice=!motionChoice;motionEnabled=motionChoice;if(!motionEnabled){if(motionTimer!==null)clearTimeout(motionTimer);motionTimer=null;byId('pet').setAttribute('data-care-motion','')}updateMotion()});
 byId('care-jump').addEventListener('click',()=>byId('care-dashboard').scrollIntoView({block:'start'}));
 byId('memory-start').addEventListener('click',()=>{
  if(blocked)return;const count=Number(byId('memory-size').value);if(![3,4,6].includes(count)){byId('memory-message').textContent='Выберите количество пар.';return}
  if(memory&&!memory.finished&&!confirm('Начать заново? Текущая незавершённая игра не сохранится.'))return;
  if(memoryTimer!==null){clearTimeout(memoryTimer);memoryTimer=null}const cards=Array.from({length:count},(_,i)=>[{symbol:i,matched:false},{symbol:i,matched:false}]).flat();for(let i=cards.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[cards[i],cards[j]]=[cards[j],cards[i]]}
  memory={cards,open:[],locked:false,finished:false,count};byId('memory-start').textContent='Начать заново';byId('memory-message').textContent=`Всего пар: ${count}. Откройте первую карточку.`;renderMemory();
 });
 for(let i=0;i<12;i++)byId(`memory-card-${i}`).addEventListener('click',()=>{
  if(blocked||!memory||memory.finished||memory.locked||!memory.cards[i]||memory.cards[i].matched||memory.open.includes(i))return;
  memory.open.push(i);if(memory.open.length===1){byId('memory-message').textContent='Откройте вторую карточку.';renderMemory();return}
  const [a,b]=memory.open;if(memory.cards[a].symbol===memory.cards[b].symbol){memory.cards[a].matched=true;memory.cards[b].matched=true;memory.open=[];const found=memory.cards.filter(c=>c.matched).length/2;
   if(found===memory.count){memory.finished=true;const badges=pet.memoryBadges.includes(memory.count)?pet.memoryBadges:[...pet.memoryBadges,memory.count];const wasNew=badges.length!==pet.memoryBadges.length;const saved=persist({...pet,memoryWins:Math.min(9999,pet.memoryWins+1),memoryBadges:badges},'Результат игры сохранён в этом браузере.');byId('memory-message').textContent=saved?`Все пары найдены! ${wasNew?'Получена новая отметка.':'Можно сыграть ещё раз.'}`:`Все пары найдены, но результат не сохранён. ${message.textContent}`;byId('memory-start').textContent='Играть ещё раз';renderMemory();return}
   byId('memory-message').textContent=`Пара найдена! ${found} из ${memory.count}.`;renderMemory();return;
  }
  memory.locked=true;byId('memory-message').textContent='Не совпало — попробуйте снова.';renderMemory();const current=memory;memoryTimer=setTimeout(()=>{memoryTimer=null;if(memory!==current)return;memory.open=[];memory.locked=false;renderMemory()},800);
 });
 byId('character-favorite').addEventListener('click',()=>{
  if(blocked)return;const favorite=!pet.favorite;
  persist({...pet,favorite},favorite?'Персонаж добавлен в избранное.':'Персонаж убран из избранного.');byId('character-action-message').textContent=message.textContent;
 });
 for(const tone of Object.keys(tones))byId(`character-tone-${tone}`).addEventListener('click',()=>{
  if(blocked)return;if(pet.tone===tone){byId('character-appearance-message').textContent=`Фон «${tones[tone]}» уже выбран.`;return}
  persist({...pet,tone},`Фон «${tones[tone]}» сохранён в этом браузере.`);byId('character-appearance-message').textContent=message.textContent;
 });
 for(const emotion of Object.keys(emotions))byId(`pet-emotion-${emotion}`).addEventListener('click',()=>{
  if(blocked)return;if(pet.emotion===emotion){byId('pet-emotion-message').textContent=`Эмоция «${emotions[emotion]}» уже выбрана.`;return}
  if(persist({...pet,emotion},'Выбранная эмоция сохранена в этом браузере.')){byId('pet-emotion-message').textContent=`Выбрано: ${emotions[emotion]}.`;setReaction(`Сегодня выбираем: ${emotions[emotion].toLocaleLowerCase('ru-RU')}!`)}
 });
 document.querySelectorAll('[data-pet-world-target]').forEach(button=>button.addEventListener('click',()=>{const id=button.dataset.petWorldTarget;if(['pet-emotions','pet-mini','pet-room'].includes(id)){const target=byId(id);let parent=target.parentElement;while(parent){if(parent.tagName==='DETAILS')parent.open=true;parent=parent.parentElement}target.scrollIntoView({behavior:'smooth',block:'start'})}}));
 // These short app stories are replayable; only the first completion awards XP.
 let worldApp=null,worldStep=0,worldFinished=false;
 const stories={
  gallery:{icon:'▧',label:'ГАЛЕРЕЯ',title:'Пропавшая эмоция',story:'На снимке праздник: друзья смеются и радуются встрече. Какая эмоция потерялась?',puzzle:'🎈  ☺  🎁  ❔  ✨',choices:['Радость','Грусть','Сон'],answer:0,success:'Снимок снова сияет! Радость вернулась в галерею.'},
  music:{icon:'♫',label:'МУЗЫКА',title:'Мелодия города',story:'Цифровой оркестр потерял ритм. Повторите последовательность из трёх цветов. Это визуальная игра без звука.',puzzle:'🔵 → 🟡 → 🟣',choices:['🔵 Синий','🟡 Жёлтый','🟣 Фиолетовый'],sequence:[0,1,2],success:'Мелодия восстановлена! Город снова звучит.'},
  messages:{icon:'✉',label:'СООБЩЕНИЯ',title:'Письмо другу',story:'Друг пишет: «У меня сегодня ничего не получается, мне грустно». Как ответить?',puzzle:'💬 «Мне сейчас нужна поддержка…»',choices:['Я рядом. Хочешь рассказать?','Не мешай мне','Это не важно'],answer:0,success:'Друг почувствовал поддержку. Сообщение доставлено!'}
 };
 function openWorld(id){if(!Object.hasOwn(stories,id))return;worldApp=id;worldStep=0;worldFinished=false;const story=stories[id];byId('world-home').hidden=true;byId('world-app').hidden=false;byId('world-app-icon').textContent=story.icon;byId('world-app-label').textContent=story.label;byId('world-app-title').textContent=story.title;byId('world-app-story').textContent=story.story;byId('world-puzzle').textContent=story.puzzle;byId('world-feedback').textContent='';byId('world-retry').hidden=true;story.choices.forEach((text,i)=>{const button=byId(`world-choice-${i}`);button.textContent=text;button.disabled=blocked})}
 function closeWorld(){worldApp=null;worldStep=0;worldFinished=false;byId('world-home').hidden=false;byId('world-app').hidden=true}
 for(const id of Object.keys(stories))byId(`world-open-${id}`).addEventListener('click',()=>openWorld(id));
 byId('world-back').addEventListener('click',closeWorld);byId('world-retry').addEventListener('click',()=>{if(worldApp)openWorld(worldApp)});
 for(let i=0;i<3;i++)byId(`world-choice-${i}`).addEventListener('click',()=>{
  if(!worldApp||worldFinished||blocked)return;const story=stories[worldApp],expected=story.sequence?story.sequence[worldStep]:story.answer;
  if(i!==expected){if(story.sequence)worldStep=0;byId('world-feedback').textContent=story.sequence?'Не совсем! Начните последовательность с первого цвета.':'Попробуйте ещё раз — подсказка в истории.';return}
  if(story.sequence&&++worldStep<story.sequence.length){byId('world-feedback').textContent=`Верно! Цветов выбрано: ${worldStep} из ${story.sequence.length}.`;return}
  const first=!pet.worldDone.includes(worldApp),next=first?{...pet,worldDone:[...pet.worldDone,worldApp],xp:Math.min(270,pet.xp+10)}:pet,earned=next.xp-pet.xp;
  if(first&&!persistEvent(next,'Приложение восстановлено. Прогресс сохранён в этом браузере.','play')){worldStep=0;byId('world-feedback').textContent='Не удалось сохранить результат. Попробуйте снова.';return}
  worldFinished=true;for(let n=0;n<3;n++)byId(`world-choice-${n}`).disabled=true;byId('world-retry').hidden=false;byId('world-feedback').textContent=story.success+(first?` +${earned} опыта${earned===0?' (достигнут максимум)':''}.`:' Вы уже получали награду за это приложение.');setReaction('Мы помогли цифровому миру!');
 });
 for(const id of ['clear','rain','snow'])byId(`atmosphere-weather-${id}`).addEventListener('click',()=>{if(blocked||id===pet.weather)return;persist({...pet,weather:id},'Погода сохранена.')});
 for(const id of ['auto','spring','summer','autumn','winter'])byId(`atmosphere-season-${id}`).addEventListener('click',()=>{if(blocked||id===pet.season)return;persist({...pet,season:id},'Время года сохранено.')});
 for(const id of ['personal','living','legacy'])byId(`room-select-${id}`).addEventListener('click',()=>{if(blocked||!syncCare()||id===pet.roomSelection)return;if(persist({...pet,roomSelection:id},'Комната выбрана.')){byId('room-reaction').textContent='Здесь можно обустроить уютное место.';byId('pet-quiet-message').textContent=''}});
 for(let i=0;i<2;i++)byId(`room-own-select-${i}`).addEventListener('click',()=>{if(blocked||!syncCare()||pet.roomSelection==='legacy')return;const room=pet.roomSelection,item=rooms[selected].items[i],current=pet.roomItemsByRoom[room],active=current.includes(item.id),updated=active?current.filter(id=>id!==item.id):[...current,item.id];if(persist({...pet,roomItemsByRoom:{...pet.roomItemsByRoom,[room]:updated}},'Обстановка комнаты сохранена.'))byId('room-reaction').textContent=active?`${item.name} убран(а). Вещь можно поставить снова.`:`${item.name} теперь в комнате.`});
 function chooseRoomItem(item){
  if(blocked||pet.roomSelection!=='legacy'||!Object.hasOwn(roomLevels,item)||lvl()<roomLevels[item])return;
  const active=pet.roomItems.includes(item),roomItems=active?pet.roomItems.filter(value=>value!==item):[...pet.roomItems,item];
  if(persist({...pet,roomItems},'Оформление сохранено в этом браузере.')){byId('pet-room-message').textContent=active?`${roomNames[item]} ${roomVerbs[item][1]}. Украшение можно поставить снова.`:`${roomNames[item]} ${roomVerbs[item][0]} в комнате.`;setReaction('Обновляем наш уютный уголок!')}
 }
 for(const item of Object.keys(roomLevels))byId(`pet-room-select-${item}`).addEventListener('click',()=>chooseRoomItem(item));
 // Scene interactions are gentle authored moments, not rewards or generated chat.
 const sceneVoices={lumi:{hello:'Привет! Как хорошо, что ты рядом.',item:['Какой уютный огонёк. Посидим рядом?','Мягкая подушка! Здесь хорошо мечтать.']},mira:{hello:'Рада тебя видеть. Побудем немного вместе?',item:['Приготовим чай и устроим уютную паузу.','Какие красивые цветы. Они делают комнату уютнее.']},soli:{hello:'Привет! Давай вместе исследовать комнату!',item:['Мишка тоже рад нашей встрече!', 'Какая мягкая звёздочка! Давай немного отдохнём.']}};
 byId('scene-pet').addEventListener('click',()=>{if(!syncCare())return;if(pet.mood===100){message.textContent='Настроение уже на максимуме.';setReaction('Как приятно быть рядом!');return}if(persistEvent({...pet,mood:Math.min(100,pet.mood+3),careMoodAt:Date.now()},'Настроение улучшилось.','pet')){setReaction('Как приятно быть рядом!');byId('room-reaction').textContent='Как приятно быть рядом!'}});
 byId('scene-hello').addEventListener('click',()=>{if(blocked)return;const line=sceneVoices[selected].hello;byId('room-reaction').textContent=line;setReaction(line)});
 for(let i=0;i<2;i++)byId(`scene-item-${i}`).addEventListener('click',()=>{if(blocked||pet.roomSelection==='legacy'||!pet.roomItemsByRoom[pet.roomSelection].includes(rooms[selected].items[i].id))return;const line=sceneVoices[selected].item[i];byId('room-reaction').textContent=line;setReaction(line)});
 for(const item of Object.keys(roomLevels))byId(`scene-legacy-${item}`).addEventListener('click',()=>{if(blocked||pet.roomSelection!=='legacy'||!pet.roomItems.includes(item))return;const line=({plant:'Как приятно, когда рядом есть зелень.',lamp:'Мягкий свет делает комнату уютнее.',rug:'Уютное место, чтобы расположиться рядом.',pillow:'Мягкая подушка так и зовёт отдохнуть.',book:'Давай полистаем книжку вместе.',blanket:'Под пледом особенно уютно.'})[item];byId('room-reaction').textContent=line;setReaction(line)});
 for(const choice of ['book','window','breathe'])byId(`scene-quiet-${choice}`).addEventListener('click',()=>{if(blocked)return;byId('pet-quiet-choice').value=choice;byId('pet-quiet-start').click()});
 byId('pet-quiet-start').addEventListener('click',()=>{if(blocked)return;const choice=byId('pet-quiet-choice').value;if(!Object.hasOwn(quietReactions[selected],choice))return;const text=choice==='book'&&pet.roomSelection==='personal'&&selected==='mira'?'Приготовим чай и немного побудем вместе.':choice==='book'&&pet.roomSelection==='personal'&&selected==='soli'?'Давай придумаем добрую историю для мишки.':quietReactions[selected][choice];byId('pet-quiet-message').textContent=text;byId('room-reaction').textContent=text;setReaction(text)});
 const guideKey='giftos-pet-guide-v1';try{byId('pet-introduction').hidden=localStorage.getItem(guideKey)==='done'}catch{byId('pet-guide-message').textContent='Не удалось прочитать настройку подсказок в браузере.'}
 byId('pet-guide-dismiss').addEventListener('click',()=>{try{localStorage.setItem(guideKey,'done');byId('pet-introduction').hidden=true;byId('pet-guide-message').textContent=''}catch{byId('pet-guide-message').textContent='Не удалось сохранить настройку. Подсказки можно свернуть.'}});
 byId('pet-guide-show').addEventListener('click',()=>{byId('pet-introduction').hidden=false;byId('pet-introduction').open=true;byId('pet-introduction').scrollIntoView({block:'start'});});
 byId('pet-room-none').addEventListener('click',()=>{if(!blocked&&pet.roomSelection==='legacy'&&pet.roomItems.length&&persist({...pet,roomItems:[]},'Оформление сохранено в этом браузере.'))byId('pet-room-message').textContent='Все предметы убраны. Их можно поставить снова.'});
 byId('pet-play').addEventListener('click',()=>{
  if(!syncCare())return;if(pet.energy<10){message.textContent='Для игры нужно минимум 10 энергии. Выберите отдых или угощение.';setReaction(voices[selected].low);return}
  const old=lvl(),next={...pet,energy:pet.energy-10,mood:Math.min(100,pet.mood+10),careMoodAt:pet.mood<100?Date.now():pet.careMoodAt,xp:Math.min(270,pet.xp+10)};
  const level=Math.min(10,Math.floor(next.xp/30)+1);if(persistEvent(next,level>old?`Новый уровень ${level}! ${pet.name} становится опытнее.`:`${pet.name} поиграл и хорошо провёл время.`,'play')){setReaction(voices[selected].play);animateCare('play')};
 });
 byId('pet-feed').addEventListener('click',()=>{if(!syncCare())return;if(pet.energy===100&&pet.mood===100){message.textContent='Энергия и настроение уже на максимуме.';setReaction(voices[selected].full);return}if(persistEvent({...pet,energy:Math.min(100,pet.energy+15),mood:Math.min(100,pet.mood+2),careEnergyAt:pet.energy<100?Date.now():pet.careEnergyAt,careMoodAt:pet.mood<100?Date.now():pet.careMoodAt},`${pet.name} с удовольствием перекусил.`,'feed')){setReaction(voices[selected].feed);animateCare('feed')}});
 byId('pet-rest').addEventListener('click',()=>{if(!syncCare())return;if(pet.energy===100){message.textContent='Энергия уже на максимуме.';setReaction(voices[selected].full);return}if(persistEvent({...pet,energy:Math.min(100,pet.energy+25),careEnergyAt:Date.now()},`${pet.name} отдохнул.`,'rest')){setReaction(voices[selected].rest);animateCare('rest')}});
 byId('pet-name-form').addEventListener('submit',e=>{e.preventDefault();const name=byId('pet-name-input').value.trim(),notice=byId('pet-profile-message');if(!name||name.length>24){notice.textContent='Введите имя от 1 до 24 символов.';return}if(name===pet.name){notice.textContent='Имя не изменилось.';return}persist({...pet,name},'Имя сохранено в этом браузере.');notice.textContent=message.textContent});
 function clearRound(){round=null;byId('pet-mini-message').textContent='Начните раунд, когда будете готовы.'}
 byId('pet-mini-start').addEventListener('click',()=>{
  if(blocked||round!==null)return;if(pet.energy<10){byId('pet-mini-message').textContent='Нужно хотя бы 10 энергии. Отдохните или угостите спутника.';return}
  round=Math.floor(Math.random()*3);byId('pet-mini-message').textContent='Искра спрятана. Выберите одну звезду.';setReaction('Интересно, где спряталась искра?');renderKeepingNameDraft();
 });
 for(let i=0;i<3;i++)byId(`pet-mini-${i}`).addEventListener('click',()=>{
  if(blocked||round===null)return;if(pet.energy<10){clearRound();renderKeepingNameDraft();byId('pet-mini-message').textContent='Не хватает энергии. Восстановите её и начните новый раунд.';return}
  const found=i===round,old=lvl(),next={...pet,energy:pet.energy-10,mood:Math.min(100,pet.mood+10),careMoodAt:pet.mood<100?Date.now():pet.careMoodAt,xp:Math.min(270,pet.xp+(found?20:10))},earned=next.xp-pet.xp,level=Math.min(10,Math.floor(next.xp/30)+1);
  if(persistEvent(next,level>old?`Новый уровень ${level}!`:found?'Искра найдена!':'Хорошая попытка!','play')){round=null;renderKeepingNameDraft();setReaction(found?'Вот она, искра!':'Ничего, попробуем ещё!');byId('pet-mini-message').textContent=`${found?'Искра найдена!':'На этот раз искра была в другой звезде.'} +${earned} опыта${earned===0?' (достигнут максимум)':''}, −10 энергии.`}
 });
 function clearBackupPreview(text=''){backupSequence++;backupCandidate=null;byId('pet-backup-restore').disabled=true;byId('pet-backup-preview').textContent=text}
 byId('pet-backup-download').addEventListener('click',()=>{
  if(blocked||!syncCare())return;clearBackupPreview();
  try{if(localStorage.getItem(key)!==raw){blocked=true;message.textContent='Сохранение изменилось в другой вкладке. Обновите страницу перед скачиванием.';render();return}
   const doc={format:'giftos-pet-backup',version:1,companion:selected,pet:canonical(pet)},blob=new Blob([JSON.stringify(doc,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),link=document.createElement('a');
   link.href=url;link.download=`giftos-pet-${selected}.json`;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);byId('pet-backup-preview').textContent='Копия выбранного спутника подготовлена. Храните файл в надёжном месте.';
  }catch{byId('pet-backup-preview').textContent='Не удалось подготовить копию. Проверьте доступ к браузерному хранилищу.'}
 });
 byId('pet-backup-file').addEventListener('change',async e=>{
  clearBackupPreview();const file=e.target.files?.[0],sequence=backupSequence,selection=selected,originalRaw=raw;if(!file||blocked)return;
  if(file.size>16384){byId('pet-backup-preview').textContent='Файл слишком большой. Допустимо до 16 КБ.';return}
  try{const text=await file.text();if(sequence!==backupSequence||selection!==selected)return;if(originalRaw!==raw){clearBackupPreview('Прогресс изменился во время чтения. Выберите файл заново.');return}if(text.length>16384)throw Error('size');const doc=JSON.parse(text);
   if(!doc||doc.format!=='giftos-pet-backup'||doc.version!==1||doc.companion!==selection||!valid(doc.pet))throw Error('invalid');
   const hasHistory=doc.pet.history!==undefined,hasRooms=doc.pet.roomItemsByRoom!==undefined;const restored={...canonical(doc.pet),...(hasHistory?{}:{history:pet.history,historyEnabled:pet.historyEnabled}),...(hasRooms?{}:{roomItemsByRoom:pet.roomItemsByRoom,roomSelection:pet.roomSelection}),...(doc.pet.weather===undefined?{weather:pet.weather}:{}),...(doc.pet.season===undefined?{season:pet.season}:{}),careEnergyAt:Date.now(),careMoodAt:Date.now()};backupCandidate={selection,raw:originalRaw,pet:restored};
   byId('pet-backup-preview').textContent=`Копия для «${companions[selection].name}»: имя ${restored.name}, уровень ${Math.min(10,Math.floor(restored.xp/30)+1)}, энергия ${restored.energy}, настроение ${restored.mood}, предметов ${restored.roomItems.length}, эмоция ${emotions[restored.emotion]}, фон ${tones[restored.tone]}, избранное ${restored.favorite?'да':'нет'}, игр с парами ${restored.memoryWins}, отметок ${restored.memoryBadges.length} из 3; ${hasRooms?'комнаты и их вещи будут восстановлены':'новые комнаты останутся без изменений'}; ${hasHistory?`записей истории ${restored.history.length}`:'история останется без изменений'}; ${doc.pet.weather===undefined&&doc.pet.season===undefined?'атмосфера останется без изменений':'настройки атмосферы из копии будут восстановлены'}; отсчёт состояния начнётся при восстановлении; приложений восстановлено ${restored.worldDone.length} из 3. Ничего ещё не изменено.`;byId('pet-backup-restore').disabled=blocked;
  }catch{if(sequence===backupSequence&&selection===selected)byId('pet-backup-preview').textContent='Файл не подходит для выбранного спутника или повреждён. Прогресс не изменён.'}
 });
 byId('pet-backup-restore').addEventListener('click',()=>{
  const candidate=backupCandidate;if(blocked||!candidate||candidate.selection!==selected)return;
  if(candidate.raw!==raw){clearBackupPreview('Прогресс изменился после проверки файла. Выберите файл заново.');return}
  if(!confirm('Заменить прогресс выбранного спутника содержимым копии? Имя, опыт, энергия, настроение и комнаты и вещи (если есть в копии), эмоция, фон, избранное, история и атмосфера (если есть в копии), результаты игры и прогресс цифрового мира будут заменены. Другие спутники и матрицы не изменятся.'))return;
  if(blocked||backupCandidate!==candidate||candidate.selection!==selected||candidate.raw!==raw){clearBackupPreview('Данные изменились во время подтверждения. Выберите файл заново.');return}
  if(persist({...candidate.pet,careEnergyAt:Date.now(),careMoodAt:Date.now()},'Прогресс спутника восстановлен в этом браузере.')){greet();clearRound();closeWorld();clearMemory();byId('pet-name-input').value=pet.name;byId('pet-room-message').textContent='';byId('pet-backup-file').value='';clearBackupPreview('Копия восстановлена. Другие спутники и матрицы не изменены.');render()}
 });
 byId('pet-reset').addEventListener('click',()=>{if(confirm('Начать игру с питомцем заново в этом браузере? Прогресс, имя и обстановка комнат выбранного спутника будут сброшены; другие спутники, матрицы и серверные данные не изменятся.')&&persist({...fresh(),history:pet.history,historyEnabled:pet.historyEnabled,weather:pet.weather,season:pet.season},'Прогресс питомца начат заново; история встреч сохранена.')){clearRound();closeWorld();clearMemory();byId('pet-room-message').textContent='';greet();render()}});
 for(const id of Object.keys(companions))byId(`pet-select-${id}`).addEventListener('click',()=>{
  if(id===selected)return;
  if(!blocked&&byId('pet-name-input').value.trim()!==pet.name&&!confirm('Имя не сохранено. Переключиться на другого спутника?'))return;
  if(motionTimer!==null)clearTimeout(motionTimer);motionTimer=null;byId('pet').setAttribute('data-care-motion','');clearRound();closeWorld();clearMemory();clearBackupPreview();byId('pet-backup-file').value='';byId('pet-room-message').textContent='';byId('room-reaction').textContent='Здесь можно обустроить уютное место.';byId('pet-quiet-message').textContent='';byId('pet-emotion-message').textContent='';byId('pet-profile-message').textContent='';byId('character-action-message').textContent='';byId('character-appearance-message').textContent='';setReaction('Рады встрече! Давайте играть.');selected=id;key=companions[id].key;load();const returning=raw!==null&&!blocked;syncCare();render();greet(returning);
 });
 window.addEventListener('storage',e=>{if(!blocked&&(e.key===key||e.key===null)&&e.newValue!==raw){clearBackupPreview();blocked=true;message.textContent='Сохранение изменилось в другой вкладке. Обновите страницу, чтобы продолжить.';clearMemory('Игра остановлена: сохранение изменилось в другой вкладке.');render()}else if(e.key&&e.key!==key&&Object.values(companions).some(c=>c.key===e.key)){renderKeepingNameDraft()}});
 load();const returning=raw!==null&&!blocked;syncCare();render();greet(returning);
 document.addEventListener('click',()=>syncCare(),true);document.addEventListener('submit',()=>syncCare(),true);document.addEventListener('change',()=>syncCare(),true);document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){syncCare();renderKeepingNameDraft();greet(true)}});window.addEventListener('focus',()=>{syncCare();renderKeepingNameDraft()});if(typeof window.setInterval==='function')window.setInterval(()=>{if(document.visibilityState==='visible'){syncCare();renderKeepingNameDraft()}},60000);
})();

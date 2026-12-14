import React, {useCallback, useEffect, useRef, useState} from 'react';
import {createRoot} from 'react-dom/client';

// The existing same-origin application remains the sole owner of its saves and
// business rules during migration. The React layer reads its rendered state and
// invokes its existing actions; it never writes those saves directly.
const ids=['lumi','mira','soli'];
const portraits={lumi:'assets/pet-companion.webp?v=1',mira:'assets/pet-companion-second.webp?v=1',soli:'assets/pet-companion-third.webp?v=1'};
const text=(doc,sel)=>doc.querySelector(sel)?.textContent?.trim()||'';
const src=(doc,sel)=>doc.querySelector(sel)?.getAttribute('src')||'';
const pressed=(doc,sel)=>doc.querySelector(sel)?.getAttribute('aria-pressed')==='true';
function snapshot(doc){
 const get=(id)=>doc.getElementById(id);const attr=(id,name)=>get(id)?.getAttribute(name)||'';
 const selected=ids.find(id=>pressed(doc,`#pet-select-${id}`))||'lumi';
 const room=['personal','living','legacy'].find(id=>pressed(doc,`#room-select-${id}`))||'legacy';
 const own=[0,1].map(i=>({label:text(doc,`#room-own-select-${i}`),active:pressed(doc,`#room-own-select-${i}`),disabled:!!get(`room-own-select-${i}`)?.disabled,src:src(doc,`#room-own-item-${i}`),hidden:!!get(`room-own-item-${i}`)?.hidden,id:`room-own-select-${i}`}));
 const legacy=['plant','lamp','rug','pillow','book','blanket'].map(id=>({id:`pet-room-select-${id}`,key:id,label:text(doc,`#pet-room-select-${id}`),active:pressed(doc,`#pet-room-select-${id}`),disabled:!!get(`pet-room-select-${id}`)?.disabled,src:src(doc,`#pet-room-${id}`),hidden:!!get(`pet-room-${id}`)?.hidden}));
 return {
  name:text(doc,'#pet-name-heading'), selected, portrait:src(doc,'#pet-portrait-image'), mood:text(doc,'#pet-mood'),energy:text(doc,'#pet-energy'),
  energyValue:Number(attr('care-energy-meter','aria-valuenow'))||0,moodValue:Number(attr('care-mood-meter','aria-valuenow'))||0,
  wellbeing:text(doc,'#pet-wellbeing'),reaction:text(doc,'#care-reaction'),message:text(doc,'#pet-message'),level:text(doc,'#pet-level'),
  actions:['pet-play','pet-feed','pet-rest'].map(id=>({id,disabled:!!get(id)?.disabled,recommended:attr(id,'data-recommended')==='true'})),
  companions:ids.map(id=>({id,name:text(doc,`#character-name-${id}`),state:text(doc,`#character-state-${id}`),portrait:portraits[id]})),
  room,rooms:['personal','living','legacy'].map(id=>({id,label:text(doc,`#room-select-${id}`),active:id===room})),
  background:get('pet-room-scene')?.style.backgroundImage||'',period:attr('pet-room-scene','data-day-period'),roomDescription:text(doc,'#room-description'),roomLabel:text(doc,'#pet-room-scene-label'),roomReaction:text(doc,'#room-reaction'),roomCharacter:src(doc,'#pet-room-character'),own,legacy,
  matrix:[...doc.querySelectorAll('.matrix-tab')].map(e=>({label:e.querySelector('strong')?.textContent||'',active:e.getAttribute('aria-pressed')==='true'})),
  chests:[...doc.querySelectorAll('#level-list .level')].map((e,i)=>({i,name:e.querySelector('.level-name strong')?.textContent||'',status:e.querySelector('.level-status')?.textContent||'',price:e.querySelector('.level-price strong')?.textContent||'',active:e.getAttribute('aria-pressed')==='true'})),
  chestName:text(doc,'#detail-title'),chestImage:src(doc,'#detail-chest'),chestState:text(doc,'#detail-state'),entry:text(doc,'#entry'),reward:text(doc,'#earnings'),slots:text(doc,'#progress-label'),viewer:text(doc,'#view-name'),
  error:!!get('pet-play')?.disabled
 };
}
function App(){
 const frame=useRef(null),observer=useRef(null),last=useRef(''),raf=useRef(0),readyRef=useRef(false),pendingLegacy=useRef(''),sheetRef=useRef(null);
 const [state,setState]=useState(null),[page,setPage]=useState('home'),[sheet,setSheet]=useState(''),[frameReady,setFrameReady]=useState(false),[frameError,setFrameError]=useState(false);
 const [installPrompt,setInstallPrompt]=useState(null),[installStatus,setInstallStatus]=useState('');
 const getDoc=()=>{try{return frame.current?.contentDocument||null}catch{return null}};
 const refresh=useCallback(()=>{const d=getDoc();if(!d?.getElementById('pet-name-heading')||!d.getElementById('detail-title'))return;const next=snapshot(d),key=JSON.stringify(next);if(key!==last.current){last.current=key;setState(next)}},[]);
 const attach=useCallback(()=>{const d=getDoc();if(!d?.getElementById('pet-name-heading')||!d.getElementById('detail-title')){observer.current?.disconnect();readyRef.current=false;last.current='';setState(null);setFrameReady(false);setFrameError(true);return}readyRef.current=true;if(pendingLegacy.current){frame.current.contentWindow.location.hash=pendingLegacy.current;pendingLegacy.current=''}observer.current?.disconnect();observer.current=new MutationObserver(()=>{cancelAnimationFrame(raf.current);raf.current=requestAnimationFrame(refresh)});observer.current.observe(d.body,{subtree:true,childList:true,characterData:true,attributes:true});setFrameReady(true);setFrameError(false);refresh()},[refresh]);
 useEffect(()=>()=>{observer.current?.disconnect();cancelAnimationFrame(raf.current)},[]);
 useEffect(()=>{const timeout=setTimeout(()=>{if(!frameReady)setFrameError(true)},12000);return()=>clearTimeout(timeout)},[frameReady]);
 useEffect(()=>{const handle=e=>{e.preventDefault();setInstallPrompt(e)};const installed=()=>{setInstallPrompt(null);setInstallStatus('Приложение добавлено.')};window.addEventListener('beforeinstallprompt',handle);window.addEventListener('appinstalled',installed);if('serviceWorker' in navigator&&window.isSecureContext)navigator.serviceWorker.register('./service-worker.js').catch(()=>{});return()=>{window.removeEventListener('beforeinstallprompt',handle);window.removeEventListener('appinstalled',installed)}},[]);
 const invoke=(selector)=>{const d=getDoc(),el=d?.querySelector(selector);if(!el||el.disabled)return;el.click();refresh()};
 const navigate=(next)=>{setSheet('');setPage(next);const hash=next==='home'?'#pet':next==='chests'?'#levels':next==='room'?'#pet-room':'#more';if(location.hash!==hash)history.pushState(null,'',hash);window.scrollTo(0,0)};
 const legacy=(hash)=>{setSheet('');if(readyRef.current&&frame.current?.contentWindow)frame.current.contentWindow.location.hash=hash;else pendingLegacy.current=hash;if(location.hash!=='#'+hash)history.pushState(null,'','#'+hash);setPage('legacy');window.scrollTo(0,0)};
 useEffect(()=>{const apply=()=>{const h=location.hash.slice(1);if(!h||h==='pet')setPage('home');else if(h==='levels')setPage('chests');else if(h==='pet-room')setPage('room');else if(h==='more')setPage('more');else {if(readyRef.current&&frame.current?.contentWindow)frame.current.contentWindow.location.hash=h;else pendingLegacy.current=h;setPage('legacy')}setSheet('')};window.addEventListener('hashchange',apply);apply();return()=>window.removeEventListener('hashchange',apply)},[]);
 useEffect(()=>{if(!sheet)return;const previous=document.activeElement;const dialog=sheetRef.current;const focusables=()=>[...dialog.querySelectorAll('button:not(:disabled),a[href],input,select,textarea')];focusables()[0]?.focus();const onKey=e=>{if(e.key==='Escape'){e.preventDefault();setSheet('');return}if(e.key!=='Tab')return;const elements=focusables();if(!elements.length)return;const first=elements[0],last=elements[elements.length-1];if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus()}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus()}};document.addEventListener('keydown',onKey);return()=>{document.removeEventListener('keydown',onKey);previous?.focus?.()}},[sheet]);
 const install=async()=>{if(!installPrompt)return;try{await installPrompt.prompt();await installPrompt.userChoice}catch{}setInstallPrompt(null)};
 const scene=state&&<div className="world-scene" style={{backgroundImage:state.background}} data-period={state.period} aria-label={state.roomDescription}>
  <div className="world-tint"/><img className="world-character" src={state.roomCharacter||state.portrait} alt=""/>
  {state.room!=='legacy'&&state.own.map((item,i)=>!item.hidden&&<img key={item.id} className={`world-item item-${i}`} src={item.src} alt=""/>)}
  {state.room==='legacy'&&state.legacy.map((item,i)=>!item.hidden&&(item.src?<img key={item.id} className={`world-legacy legacy-${i}`} src={item.src} alt=""/>:<span key={item.id} className={`world-legacy legacy-${item.key}`}/>))}
 </div>;
 return <div className="app-shell">
  <header className="app-top"><div className="app-brand"><img src="assets/app-icon-192.png" alt=""/><span>пространство</span></div><span className="demo-badge"><i/> демо</span></header>
  <main className={page==='legacy'?'app-main legacy-main':'app-main'}>
   {!frameReady&&<div className="loading"><span className="loading-dot"/>{frameError?'Не удалось открыть данные приложения. Обновите страницу или откройте прежнюю версию.':'Открываем ваше пространство…'}{frameError&&<a href="legacy.html">Прежняя версия</a>}</div>}
   {state&&page==='home'&&<div className="home-view">
    <div className="home-topline"><div><p className="eyebrow">ВАШ ПЕРСОНАЖ</p><h1>{state.name}</h1><span className="wellbeing"><i/>{state.wellbeing}</span></div><button className="small-link" onClick={()=>setSheet('characters')}>Сменить <span aria-hidden="true">⌄</span></button></div>
    <button className="scene-link" onClick={()=>navigate('room')} aria-label="Открыть комнаты персонажа">{scene}<span className="scene-caption">В комнату <span aria-hidden="true">↗</span></span></button>
    <div className="reaction" aria-live="polite"><span className="reaction-icon" aria-hidden="true">✦</span><p>{state.reaction||'Рады встрече!'}</p></div>
    <div className="metrics"><Metric label="Энергия" value={state.energy} percent={state.energyValue}/><Metric label="Настроение" value={state.mood} percent={state.moodValue} warm/></div>
    <div className="care-heading"><h2>Проведём время вместе?</h2><button className="text-link" onClick={()=>legacy('character-settings')}>Настройки</button></div>
    <div className="action-grid">{[['pet-play','✦','Поиграть','−10 энергии'],['pet-feed','♡','Угостить','+15 энергии'],['pet-rest','☾','Отдохнуть','+25 энергии']].map(([id,icon,label,hint])=>{const a=state.actions.find(x=>x.id===id);return <button key={id} className={a?.recommended?'action recommended':'action'} disabled={a?.disabled} onClick={()=>invoke(`#${id}`)}><span className="action-icon">{icon}</span><strong>{label}</strong><small>{hint}</small>{a?.recommended&&<span className="recommended-label">Сейчас кстати</span>}</button>})}</div>
    {state.message&&<p className="action-message" role="status">{state.message}</p>}
    <div className="home-shortcuts"><button onClick={()=>navigate('room')}><span className="shortcut-icon">⌂</span><span><strong>Комнаты</strong><small>Личное пространство</small></span><b>›</b></button><button onClick={()=>setSheet('characters')}><span className="shortcut-icon">♡</span><span><strong>Персонажи</strong><small>Ваша коллекция</small></span><b>›</b></button></div>
   </div>}
   {state&&page==='room'&&<div className="room-view"><div className="screen-heading"><button className="back" onClick={()=>navigate('home')} aria-label="Назад">‹</button><div><p className="eyebrow">ЛИЧНОЕ ПРОСТРАНСТВО</p><h1>Комнаты</h1></div></div>
    <div className="room-switch" aria-label="Комнаты персонажа">{state.rooms.map(r=><button key={r.id} aria-pressed={r.active} onClick={()=>invoke(`#room-select-${r.id}`)}>{r.label}</button>)}</div>
    {scene}<p className="room-description">{state.roomDescription}</p><p className="room-note" aria-live="polite">{state.roomReaction}</p><div className="room-section-heading"><h2>Вещи в комнате</h2><span>{state.roomLabel}</span></div>
    <div className="things">{(state.room==='legacy'?state.legacy:state.own).map(item=><button key={item.id} disabled={item.disabled} aria-pressed={item.active} onClick={()=>invoke(`#${item.id}`)}><span className="thing-dot">{item.active?'✓':'+'}</span><span>{item.label}</span></button>)}</div><button className="secondary-wide" onClick={()=>legacy('pet-room')}>Больше о комнате и спокойные занятия <span>›</span></button>
   </div>}
   {state&&page==='chests'&&<div className="chests-view"><div className="screen-title"><div><p className="eyebrow">ВИРТУАЛЬНАЯ МАТРИЦА</p><h1>Сундуки</h1></div><span className="screen-pill">Демо</span></div><p className="disclaimer">Это симуляция: покупки и выплаты не подключены.</p><div className="matrix-controls">{state.matrix.map((m,i)=><button key={i} aria-pressed={m.active} onClick={()=>invoke(`.matrix-tab[data-matrix="${i}"]`)}>{m.label}</button>)}</div><div className="chest-selector" aria-label="Выбор сундука">{state.chests.map(c=><button key={c.i} aria-pressed={c.active} aria-label={`${c.name}, ${c.status}`} onClick={()=>invoke(`#level-list [data-index="${c.i}"]`)}>{String(c.i+1).padStart(2,'0')}</button>)}</div><section className="chest-card"><img src={state.chestImage} alt=""/><div><p className="eyebrow">УЧАСТНИК: {state.viewer}</p><h2>{state.chestName}</h2><span className="chest-state">{state.chestState}</span></div><div className="chest-data"><span>Стоимость активации<strong>{state.entry}</strong></span><span>При заполнении<strong>{state.reward}</strong></span><span>Активировано<strong>{state.slots}</strong></span></div></section><button className="primary-wide" onClick={()=>legacy('levels')}>Слоты и участники <span>›</span></button><p className="small-note">Уровни, начисления и участники виртуальные. Реальных платежей нет.</p></div>}
   {page==='more'&&<div className="more-view"><div className="screen-title"><div><p className="eyebrow">ПРОСТРАНСТВО</p><h1>Ещё</h1></div></div><p className="more-intro">Дополнительные возможности и данные приложения.</p><div className="more-list">{[['pet','Персонажи: все возможности','Настройки, история, игры и копии'],['overview','Обзор матрицы','Баланс и история'],['tree-heading','Партнёры','Виртуальная сеть'],['catalog','Продукты','Каталог цифровых продуктов'],['sponsors','Спонсоры и услуги','Закрытый каталог'],['admin','Администратор','Отдельный защищённый доступ']].map(([hash,title,sub])=><button key={hash} onClick={()=>legacy(hash)}><span><strong>{title}</strong><small>{sub}</small></span><b>›</b></button>)}</div><details className="install-info"><summary>Добавить на главный экран</summary><p>На iPhone в Safari нажмите «Поделиться» → «На экран Домой». На Android откройте меню браузера и выберите установку приложения, если она доступна.</p>{installPrompt&&<button onClick={install}>Установить приложение</button>}{installStatus&&<p>{installStatus}</p>}<p>Данные остаются на устройстве и не синхронизируются. Установленное приложение может использовать отдельное хранилище — заранее скачайте копии матриц и персонажей. Автономный режим пока не настроен.</p></details></div>}
   <div className={page==='legacy'?'legacy-frame-wrap active':'legacy-frame-wrap'} aria-hidden={page!=='legacy'}>
    {page==='legacy'&&<div className="legacy-header"><button className="back" onClick={()=>navigate('more')} aria-label="Вернуться">‹</button><span>Все возможности</span></div>}
    <iframe ref={frame} src="legacy.html?embedded=1#pet" title="Все возможности приложения" tabIndex={page==='legacy'?0:-1} onLoad={attach}/>
   </div>
  </main>
  {page!=='legacy'&&<nav className="bottom-nav" aria-label="Основные разделы"><button aria-current={page==='home'||page==='room'?'page':undefined} onClick={()=>navigate('home')}><span>♧</span>Персонаж</button><button aria-current={page==='chests'?'page':undefined} onClick={()=>navigate('chests')}><span>▣</span>Сундуки</button><button aria-current={page==='more'?'page':undefined} onClick={()=>navigate('more')}><span>•••</span>Ещё</button></nav>}
  {sheet==='characters'&&state&&<div className="sheet-backdrop" onClick={()=>setSheet('')}><section className="sheet" ref={sheetRef} role="dialog" aria-modal="true" aria-labelledby="sheet-title" onClick={e=>e.stopPropagation()}><div className="sheet-head"><h2 id="sheet-title">Ваши персонажи</h2><button onClick={()=>setSheet('')} aria-label="Закрыть">×</button></div><p>У каждого свой уход и свои комнаты.</p><div className="character-list">{state.companions.map(c=><button key={c.id} aria-pressed={c.id===state.selected} onClick={()=>{invoke(`#pet-select-${c.id}`);setSheet('')}}><img src={c.portrait} alt=""/><span><strong>{c.name}</strong><small>{c.state}</small></span><b>{c.id===state.selected?'✓':'›'}</b></button>)}</div></section></div>}
 </div>;
}
function Metric({label,value,percent,warm}){return <div className="metric"><div><span>{label}</span><strong>{value}</strong></div><div className="metric-track" role="meter" aria-label={label} aria-valuemin="0" aria-valuemax="100" aria-valuenow={percent}><span className={warm?'warm':''} style={{width:`${Math.max(0,Math.min(100,percent))}%`}}/></div></div>}

createRoot(document.getElementById('root')).render(<App/>);

(() => {
 const tabs=[...document.querySelectorAll('[data-page]')],panels=[...document.querySelectorAll('[data-panel]')],side=[...document.querySelectorAll('[data-section]')];
 const moreToggle=document.getElementById('mobile-more-toggle'),moreMenu=document.getElementById('mobile-more-menu');
 function setMore(open){if(!moreToggle||!moreMenu)return;moreMenu.hidden=!open;moreToggle.setAttribute('aria-expanded',String(open))}
 if(moreToggle&&moreMenu){moreToggle.addEventListener('click',()=>setMore(moreMenu.hidden));document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!moreMenu.hidden){setMore(false);moreToggle.focus()}});document.addEventListener('click',e=>{if(!moreMenu.hidden&&!e.target.closest('.mobile-nav'))setMore(false)})}
 const route={pet:'pet','pet-choose-title':'pet','pet-room':'pet','memory-game':'pet','character-profile-title':'pet','character-settings':'pet',overview:'overview',levels:'chests','tree-heading':'network','journal-section':'network',catalog:'products',sponsors:'sponsors','sponsor-guidelines':'sponsors',admin:'admin',rules:'overview'};
 const pageHash={pet:'pet',chests:'levels',network:'tree-heading',overview:'overview',products:'catalog',sponsors:'sponsors',admin:'admin'};
 function record(hash){if(location.hash!=='#'+hash)history.pushState(null,'','#'+hash)}
 const headings={pet:['Персонажи','Позаботьтесь о своём персонаже.','ПЕРСОНАЖИ'],overview:['Обзор матрицы','Уровни, баланс и история выбранного участника.','ОБЗОР'],chests:['Сундуки','Ваши уровни и прогресс в выбранной матрице.','СУНДУКИ'],network:['Партнёры','Виртуальная сеть и история участников.','ПАРТНЁРЫ'],products:['Продукты','Пространство цифровых продуктов для саморазвития.','ПРОДУКТЫ'],sponsors:['Спонсоры и услуги','Пространство предложений сообщества.','УСЛУГИ'],admin:['Администратор','Управление серверными данными и продуктами.','АДМИНИСТРАТОР']};
 function reveal(hash){let node=document.getElementById(hash);if(node&&['sponsor-guidelines','character-settings'].includes(hash))node.open=true;while(node){if(node.tagName==='DETAILS')node.open=true;node=node.parentElement}}
 function show(page,{focusTarget=null,scroll=false}={}){
  if(!['overview','chests','network','pet','products','sponsors','admin'].includes(page))page='overview';
  const [title,description,crumb]=headings[page];
  document.querySelector('#page-title').textContent=title;document.querySelector('#page-description').textContent=description;document.querySelector('#breadcrumb-page').textContent=crumb;
  panels.forEach(p=>p.hidden=p.dataset.panel!==page);
  document.querySelectorAll('[data-matrix-context]').forEach(el=>el.hidden=!['overview','chests','network','products'].includes(page));
  tabs.forEach(t=>{if(t.dataset.page===page)t.setAttribute('aria-current','page');else t.removeAttribute('aria-current')});
  if(moreToggle){if(['overview','network','products','sponsors','admin'].includes(page))moreToggle.setAttribute('aria-current','page');else moreToggle.removeAttribute('aria-current')}
  setMore(false);
  side.forEach(a=>a.classList.toggle('active',a.dataset.section===page && a.getAttribute('href')!=='#rules'));
  if(scroll){if(focusTarget)reveal(focusTarget);const element=focusTarget?document.getElementById(focusTarget):document.querySelector('.section-tabs');element?.scrollIntoView({behavior:'smooth',block:'start'})}
 }
 tabs.forEach(t=>t.addEventListener('click',()=>{record(pageHash[t.dataset.page]);show(t.dataset.page);if(t.closest('.mobile-nav')||t.closest('.overview-shortcuts')||t.closest('.chest-related'))window.scrollTo({top:0,behavior:'smooth'})}));
 document.addEventListener('click',e=>{
  const a=e.target.closest('a[href^="#"]');if(!a)return;
  const hash=a.getAttribute('href').slice(1),page=route[hash];if(!page)return;
  e.preventDefault();record(hash);show(page,{focusTarget:hash,scroll:true});
 });
 const initial=location.hash.slice(1);show(route[initial]||'pet');if(initial)reveal(initial);
 window.addEventListener('hashchange',()=>{const hash=location.hash.slice(1);show(route[hash]||'pet');if(hash)reveal(hash)});
})();

const {test}=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');
test('section navigation updates titles and reveals only the matching panel',()=>{
 const pages=['overview','chests','network','pet','products','sponsors','admin'];
 function element(dataset={}){return {dataset,hidden:false,textContent:'',listeners:{},classList:{toggle(){}},addEventListener(name,fn){this.listeners[name]=fn},setAttribute(){},removeAttribute(){},closest(){return null},getAttribute(){return '#x'}}}
 const tabs=pages.map(page=>element({page})),panels=pages.map(panel=>element({panel})),named={};
 const document={querySelectorAll(q){return q==='[data-page]'?tabs:q==='[data-panel]'?panels:[]},querySelector(q){return named[q]||=element()},addEventListener(){},getElementById(){return null}};
 const context=vm.createContext({document,location:{hash:''},history:{replaceState(){},pushState(){}},window:{addEventListener(){},scrollTo(){}}});
 vm.runInContext(fs.readFileSync('navigation.js','utf8'),context);
 for(const [page,title] of [['pet','Персонажи'],['chests','Сундуки'],['network','Партнёры'],['products','Продукты'],['sponsors','Спонсоры и услуги'],['admin','Администратор'],['overview','Обзор матрицы']]){
  tabs.find(t=>t.dataset.page===page).listeners.click();assert.equal(named['#page-title'].textContent,title);
  assert.equal(panels.find(p=>p.dataset.panel===page).hidden,false);assert.equal(panels.filter(p=>!p.hidden).length,1);
 }
});

test('moderation guidelines link opens the sponsor section and the draft',()=>{
 const pages=['overview','chests','network','pet','products','sponsors','admin'];
 function element(dataset={}){return {dataset,hidden:false,textContent:'',open:false,listeners:{},classList:{toggle(){}},addEventListener(n,fn){this.listeners[n]=fn},setAttribute(){},removeAttribute(){},scrollIntoView(){},closest(){return null},getAttribute(){return '#x'}}}
 const tabs=pages.map(page=>element({page})),panels=pages.map(panel=>element({panel})),named={},guidelines=element(),listeners={};
 const document={querySelectorAll(q){return q==='[data-page]'?tabs:q==='[data-panel]'?panels:[]},querySelector(q){return named[q]||=element()},addEventListener(n,fn){listeners[n]=fn},getElementById(id){return id==='sponsor-guidelines'?guidelines:null}};
 const context=vm.createContext({document,location:{hash:''},history:{replaceState(){},pushState(){}},window:{addEventListener(){},scrollTo(){}}});vm.runInContext(fs.readFileSync('navigation.js','utf8'),context);
 let prevented=false;listeners.click({target:{closest(){return {getAttribute(){return '#sponsor-guidelines'}}}},preventDefault(){prevented=true}});
 assert.equal(prevented,true);assert.equal(guidelines.open,true);assert.equal(panels.find(p=>p.dataset.panel==='sponsors').hidden,false);
});

test('sponsor readiness remains an informational admin-only guide',()=>{
 const html=fs.readFileSync('legacy.html','utf8');
 const admin=html.indexOf('id="admin-content" hidden'),guide=html.indexOf('class="sponsor-readiness"'),form=html.indexOf('id="admin-sponsor-form"');
 assert.ok(admin>=0&&admin<guide&&guide<form);assert.match(html.slice(guide,form),/не автоматическая проверка сервера/);assert.match(html.slice(guide,form),/Правила не утверждены/);
});
test('mobile more menu opens, closes on selection and identifies the current extra section',()=>{
 const pages=['overview','chests','network','pet','products','sponsors','admin'],events={};
 function el(dataset={}){return {dataset,hidden:false,textContent:'',attrs:{},listeners:{},classList:{toggle(){}},addEventListener(n,f){this.listeners[n]=f},setAttribute(k,v){this.attrs[k]=v},removeAttribute(k){delete this.attrs[k]},closest(){return null},getAttribute(){return '#x'},focus(){this.focused=true}}}
 const tabs=pages.map(page=>el({page})),panels=pages.map(panel=>el({panel})),toggle=el(),menu=el(),named={};menu.hidden=true;
 const document={querySelectorAll(q){return q==='[data-page]'?tabs:q==='[data-panel]'?panels:[]},querySelector(q){return named[q]||=el()},getElementById(id){return id==='mobile-more-toggle'?toggle:id==='mobile-more-menu'?menu:null},addEventListener(n,f){(events[n]||=[]).push(f)}};
 vm.runInNewContext(fs.readFileSync('navigation.js','utf8'),{document,location:{hash:''},history:{replaceState(){},pushState(){}},window:{addEventListener(){},scrollTo(){}}});
 toggle.listeners.click();assert.equal(menu.hidden,false);assert.equal(toggle.attrs['aria-expanded'],'true');
 tabs.find(t=>t.dataset.page==='products').listeners.click();assert.equal(menu.hidden,true);assert.equal(toggle.attrs['aria-expanded'],'false');assert.equal(toggle.attrs['aria-current'],'page');
 toggle.listeners.click();events.keydown[0]({key:'Escape'});assert.equal(menu.hidden,true);assert.equal(toggle.focused,true);
 tabs.find(t=>t.dataset.page==='pet').listeners.click();assert.equal(toggle.attrs['aria-current'],undefined);
});
test('matrix controls are shown only where they supply page context',()=>{
 const pages=['overview','chests','network','pet','products','sponsors','admin'];
 function el(dataset={}){return {dataset,hidden:false,textContent:'',listeners:{},classList:{toggle(){}},addEventListener(n,f){this.listeners[n]=f},setAttribute(){},removeAttribute(){},closest(){return null},getAttribute(){return '#x'}}}
 const tabs=pages.map(page=>el({page})),panels=pages.map(panel=>el({panel})),contexts=[el(),el()],named={};
 const document={querySelectorAll(q){return q==='[data-page]'?tabs:q==='[data-panel]'?panels:q==='[data-matrix-context]'?contexts:[]},querySelector(q){return named[q]||=el()},getElementById(){return null},addEventListener(){}};
 vm.runInNewContext(fs.readFileSync('navigation.js','utf8'),{document,location:{hash:''},history:{replaceState(){},pushState(){}},window:{addEventListener(){},scrollTo(){}}});
 for(const page of pages){tabs.find(t=>t.dataset.page===page).listeners.click();assert.equal(contexts.every(c=>c.hidden),!['overview','chests','network','products'].includes(page),page)}
});
test('characters are the initial section and both primary sections stay available',()=>{
 const html=fs.readFileSync('legacy.html','utf8'),nav=html.match(/<nav class="mobile-nav"[\s\S]*?<\/nav>/)[0];
 assert.match(nav,/data-page="pet"/);assert.match(nav,/data-page="chests"/);assert.match(html,/class="legacy-game"/);assert.ok(html.indexOf('id="pet-name-form"')<html.indexOf('class="legacy-game"'));
});
test('matrix overview shortcuts preserve access without the old city navigation',()=>{
 const html=fs.readFileSync('legacy.html','utf8'),block=html.match(/<nav class="overview-shortcuts"[\s\S]*?<\/nav>/)?.[0];assert.ok(block);for(const page of ['chests','network','products'])assert.match(block,new RegExp(`data-page="${page}"`));assert.doesNotMatch(block,/Эмоград|город/i);
});
test('section changes create history entries and back restores the active panel',()=>{
 const pages=['overview','chests','network','pet','products','sponsors','admin'],events={};function el(dataset={}){return {dataset,hidden:false,textContent:'',listeners:{},classList:{toggle(){}},addEventListener(n,f){this.listeners[n]=f},setAttribute(){},removeAttribute(){},closest(){return null},getAttribute(){return '#x'}}}
 const tabs=pages.map(page=>el({page})),panels=pages.map(panel=>el({panel})),named={},location={hash:'#pet'},entries=[];
 const document={querySelectorAll(q){return q==='[data-page]'?tabs:q==='[data-panel]'?panels:[]},querySelector(q){return named[q]||=el()},addEventListener(){},getElementById(){return null}};const history={pushState(_s,_t,hash){entries.push(hash);location.hash=hash}};const window={addEventListener(n,f){events[n]=f},scrollTo(){}};
 vm.runInNewContext(fs.readFileSync('navigation.js','utf8'),{document,location,history,window});tabs.find(x=>x.dataset.page==='chests').listeners.click();tabs.find(x=>x.dataset.page==='network').listeners.click();assert.deepEqual(entries,['#levels','#tree-heading']);location.hash='#levels';events.hashchange();assert.equal(named['#page-title'].textContent,'Сундуки');assert.equal(panels.find(x=>x.dataset.panel==='chests').hidden,false);
});
test('deep links reveal closed feature containers without changing data',()=>{
 const pages=['overview','chests','network','pet','products','sponsors','admin'];function el(dataset={}){return {dataset,hidden:false,textContent:'',listeners:{},classList:{toggle(){}},addEventListener(n,f){this.listeners[n]=f},setAttribute(){},removeAttribute(){},closest(){return null},getAttribute(){return '#x'}}}
 const tabs=pages.map(page=>el({page})),panels=pages.map(panel=>el({panel})),outer={tagName:'DETAILS',open:false,parentElement:null},inner={tagName:'DETAILS',open:false,parentElement:outer},room={tagName:'SECTION',parentElement:inner},named={};const document={querySelectorAll(q){return q==='[data-page]'?tabs:q==='[data-panel]'?panels:[]},querySelector(q){return named[q]||=el()},addEventListener(){},getElementById(id){return id==='memory-game'?room:null}};
 vm.runInNewContext(fs.readFileSync('navigation.js','utf8'),{document,location:{hash:'#memory-game'},history:{pushState(){}},window:{addEventListener(){},scrollTo(){}}});assert.equal(outer.open,true);assert.equal(inner.open,true);assert.equal(panels.find(x=>x.dataset.panel==='pet').hidden,false);
});

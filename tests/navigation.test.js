const {test}=require('node:test');const assert=require('node:assert/strict');const vm=require('node:vm');const fs=require('node:fs');
test('section navigation updates titles and reveals only the matching panel',()=>{
 const pages=['overview','chests','network','pet','products','sponsors','admin'];
 function element(dataset={}){return {dataset,hidden:false,textContent:'',listeners:{},classList:{toggle(){}},addEventListener(name,fn){this.listeners[name]=fn},setAttribute(){},removeAttribute(){},closest(){return null},getAttribute(){return '#x'}}}
 const tabs=pages.map(page=>element({page})),panels=pages.map(panel=>element({panel})),named={};
 const document={querySelectorAll(q){return q==='[data-page]'?tabs:q==='[data-panel]'?panels:[]},querySelector(q){return named[q]||=element()},addEventListener(){},getElementById(){return null}};
 const context=vm.createContext({document,location:{hash:''},history:{replaceState(){}},window:{addEventListener(){},scrollTo(){}}});
 vm.runInContext(fs.readFileSync('navigation.js','utf8'),context);
 for(const [page,title] of [['pet','Мир спутника'],['chests','Сундуки'],['network','Партнёры'],['products','Продукты'],['sponsors','Спонсоры и услуги'],['admin','Администратор'],['overview','Карта города']]){
  tabs.find(t=>t.dataset.page===page).listeners.click();assert.equal(named['#page-title'].textContent,title);
  assert.equal(panels.find(p=>p.dataset.panel===page).hidden,false);assert.equal(panels.filter(p=>!p.hidden).length,1);
 }
});

test('moderation guidelines link opens the sponsor section and the draft',()=>{
 const pages=['overview','chests','network','pet','products','sponsors','admin'];
 function element(dataset={}){return {dataset,hidden:false,textContent:'',open:false,listeners:{},classList:{toggle(){}},addEventListener(n,fn){this.listeners[n]=fn},setAttribute(){},removeAttribute(){},scrollIntoView(){},closest(){return null},getAttribute(){return '#x'}}}
 const tabs=pages.map(page=>element({page})),panels=pages.map(panel=>element({panel})),named={},guidelines=element(),listeners={};
 const document={querySelectorAll(q){return q==='[data-page]'?tabs:q==='[data-panel]'?panels:[]},querySelector(q){return named[q]||=element()},addEventListener(n,fn){listeners[n]=fn},getElementById(id){return id==='sponsor-guidelines'?guidelines:null}};
 const context=vm.createContext({document,location:{hash:''},history:{replaceState(){}},window:{addEventListener(){},scrollTo(){}}});vm.runInContext(fs.readFileSync('navigation.js','utf8'),context);
 let prevented=false;listeners.click({target:{closest(){return {getAttribute(){return '#sponsor-guidelines'}}}},preventDefault(){prevented=true}});
 assert.equal(prevented,true);assert.equal(guidelines.open,true);assert.equal(panels.find(p=>p.dataset.panel==='sponsors').hidden,false);
});

test('sponsor readiness remains an informational admin-only guide',()=>{
 const html=fs.readFileSync('index.html','utf8');
 const admin=html.indexOf('id="admin-content" hidden'),guide=html.indexOf('class="sponsor-readiness"'),form=html.indexOf('id="admin-sponsor-form"');
 assert.ok(admin>=0&&admin<guide&&guide<form);assert.match(html.slice(guide,form),/не автоматическая проверка сервера/);assert.match(html.slice(guide,form),/Правила не утверждены/);
});

const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');
test('install manifest is scoped to this application and references real icons',()=>{
 const manifest=JSON.parse(fs.readFileSync('manifest.webmanifest','utf8'));assert.equal(manifest.display,'standalone');assert.equal(manifest.scope,'./');assert.equal(manifest.start_url,'./#pet');for(const icon of manifest.icons){assert.ok(fs.existsSync(icon.src));assert.equal(icon.type,'image/png')}
 const html=fs.readFileSync('index.html','utf8');assert.match(html,/rel="manifest" href="manifest.webmanifest"/);const app=fs.readFileSync('app/main.jsx','utf8');assert.match(app,/отдельное хранилище/i);assert.match(app,/Автономный режим пока не настроен/);
});
test('service worker never intercepts or caches application and admin requests',()=>{
 const listeners={},self={addEventListener(name,fn){listeners[name]=fn},skipWaiting(){},clients:{claim(){}}};vm.runInNewContext(fs.readFileSync('service-worker.js','utf8'),{self});assert.ok(listeners.install);assert.ok(listeners.activate);assert.equal(listeners.fetch,undefined);assert.doesNotMatch(fs.readFileSync('service-worker.js','utf8'),/caches\.open|cache\.put/);
});
test('install prompt is shown only when browser supplies it and remains user initiated',async()=>{
 const handlers={},calls=[],buttons=Array.from({length:2},()=>({hidden:false,addEventListener(k,f){this[k]=f}})),messages=[{textContent:''},{textContent:''}],document={querySelectorAll(q){return q==='[data-app-install]'?buttons:messages}};
 const window={isSecureContext:true,matchMedia(){return {matches:false}},addEventListener(k,f){handlers[k]=f}},navigator={serviceWorker:{register(path){calls.push(path);return Promise.resolve()}},standalone:false};vm.runInNewContext(fs.readFileSync('app-shell.js','utf8'),{window,document,navigator});assert.equal(buttons[0].hidden,true);assert.equal(calls[0],'./service-worker.js');assert.match(messages[0].textContent,/меню браузера/);
 let prompted=0;const event={preventDefault(){},prompt(){prompted++;return Promise.resolve()},userChoice:Promise.resolve({outcome:'accepted'})};handlers.beforeinstallprompt(event);assert.equal(prompted,0);assert.equal(buttons[0].hidden,false);await buttons[0].click();assert.equal(prompted,1);assert.equal(buttons[0].hidden,true);
});
test('mobile navigation is limited to two primary sections and a more menu',()=>{
 const html=fs.readFileSync('legacy.html','utf8'),nav=html.match(/<nav class="mobile-nav"[\s\S]*?<\/nav>/)[0];assert.equal((nav.match(/<button type="button" data-page="pet"/g)||[]).length,1);assert.equal((nav.match(/<button type="button" data-page="chests"/g)||[]).length,1);assert.match(nav,/<div class="mobile-more-menu"[\s\S]*?data-page="network"/);assert.match(html,/<details class="app-extras">[\s\S]*?id="pet-reset"/);for(const id of ['pet-room','pet-choose-title','memory-game','character-settings'])assert.ok(html.includes(`id="${id}"`));
});
test('React application uses the preserved same-origin engine without direct save writes',()=>{
 const pkg=JSON.parse(fs.readFileSync('package.json','utf8')),source=fs.readFileSync('app/main.jsx','utf8'),html=fs.readFileSync('index.html','utf8');assert.ok(pkg.dependencies.react&&pkg.dependencies['react-dom']);assert.match(source,/createRoot\(document\.getElementById\('root'\)\)/);assert.match(source,/legacy\.html\?embedded=1#pet/);assert.doesNotMatch(source,/localStorage\.(?:setItem|removeItem|clear)/);assert.match(html,/react-app\.bundle\.js/);assert.ok(fs.existsSync('react-app.bundle.js'));assert.ok(fs.existsSync('legacy.html'));
});

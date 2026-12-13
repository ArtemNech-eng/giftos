// Public, read-only view. Real catalog management requires server-side authorization.
(() => {
 const list=document.querySelector('#catalog-list');
 const name=document.querySelector('#level-product-name');
 const note=document.querySelector('#level-product-note');
 const esc=x=>String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 let items=[],assignments=[[],[]];
 try{
  const raw=JSON.parse(localStorage.getItem('matrix-catalog-v1')||'[]');
  if(Array.isArray(raw))items=raw.filter(x=>x&&typeof x.id==='string'&&typeof x.title==='string'&&typeof x.description==='string'&&(x.price===null||(Number.isSafeInteger(x.price)&&x.price>=0))).slice(0,100);
  const saved=JSON.parse(localStorage.getItem('matrix-product-assignments-v1')||'[]');
  if(Array.isArray(saved)&&saved.length===2)assignments=saved;
 }catch{document.querySelector('#catalog-storage').textContent='Не удалось загрузить локальный каталог.'}
 list.innerHTML=items.length?items.map(x=>`<article class="product-card"><div class="product-mark">✳</div><div class="product-content"><span class="product-kind">ЦИФРОВОЙ ПРОДУКТ</span><h3>${esc(x.title)}</h3><p>${esc(x.description)}</p><div class="product-bottom"><strong>${x.price===null?'Цена не указана':new Intl.NumberFormat('ru-RU').format(x.price)+' ₽'}</strong></div></div></article>`).join(''):'<div class="catalog-empty"><span>◇</span><strong>Продуктов пока нет</strong><p>Каталог появится после настройки администратором.</p></div>';
 window.renderAvailableProducts=(m,active)=>{
  const target=document.querySelector('#partner-products-list');
  const available=[];
  for(let level=0;level<active;level++){
   const product=items.find(x=>x.id===assignments[m]?.[level]);
   if(product)available.push({level:level+1,product});
  }
  target.innerHTML=available.length?available.map(({level,product})=>`<article class="partner-product-card"><span class="partner-product-level">СУНДУК ${String(level).padStart(2,'0')}</span><h3>${esc(product.title)}</h3><p>${esc(product.description)}</p><span class="partner-product-status">Содержимое не подключено</span></article>`).join(''):'<div class="catalog-empty"><span>◇</span><strong>Пока нет назначенных продуктов</strong><p>Продукты появятся здесь, когда они будут назначены открытым сундукам.</p></div>';
 };
 window.renderLevelProduct=(m,level,entry)=>{
  const product=items.find(x=>x.id===assignments[m]?.[level]);
  name.textContent=product?product.title:'Не назначен';
  if(!product){note.textContent='Продукт пока не назначен. Покупка и активация не подключены.';return}
  const price=product.price===null?'Цена не указана.':`Цена в каталоге: ${new Intl.NumberFormat('ru-RU').format(product.price)} ₽.`;
  const warning=product.price!==null&&product.price!==entry?' Она отличается от виртуальной стоимости активации.':'';
  note.textContent=`${product.description} ${price}${warning} Покупка и активация не подключены.`;
 };
 window.renderLevelProduct(matrix,selected,data()[selected][0]);
 window.renderAvailableProducts(matrix,(state().people.find(p=>p.id===viewId)||state().people[0]).active);
})();

// GiftOS — оформление заказа: бриф → оплата → готово.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const fmtRub = (n) => new Intl.NumberFormat('ru-RU').format(n) + ' ₽';
const DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const MONTH = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

const params = new URLSearchParams(location.search);
const state = {
  date: params.get('date') || new Date().toISOString().slice(0, 10),
  product: null,
  selectedUpsells: new Set(),
  ref: null,
  demoToken: null,
  order: null,
  method: 'sbp',
};

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function humanDate(key) {
  const d = new Date(key + 'T00:00:00');
  return `${DOW[d.getDay()]}, ${d.getDate()} ${MONTH[d.getMonth()]} ${d.getFullYear()}`;
}

function total() {
  const base = state.product.tariff.price;
  const up = state.product.upsells
    .filter((u) => state.selectedUpsells.has(u.id))
    .reduce((s, u) => s + u.price, 0);
  return { base, up, sum: base + up };
}

function upsellList() {
  return state.product.upsells.filter((u) => state.selectedUpsells.has(u.id));
}

// ---------- рендер брифа ----------
function renderBrief() {
  const p = state.product;
  $('#flow-slot').textContent = `слот: ${humanDate(state.date)}`;

  $('#brief-fields').innerHTML = p.briefFields.map((f) => {
    const id = `f-${f.id}`;
    const label = `<span class="field-label">${esc(f.label)} ${f.required ? '<b>*</b>' : '<span class="opt">необязательно</span>'}</span>`;
    const hint = f.hint ? `<span class="field-hint">${esc(f.hint)}</span>` : '';
    let control = '';
    if (f.type === 'textarea') {
      control = `<textarea id="${id}" name="${f.id}" rows="2" placeholder="${esc(f.placeholder || '')}" ${f.required ? 'required' : ''}></textarea>`;
    } else if (f.type === 'select') {
      control = `<select id="${id}" name="${f.id}" ${f.required ? 'required' : ''}>
        <option value="">— выберите —</option>
        ${f.options.map((o) => `<option>${esc(o)}</option>`).join('')}
      </select>`;
    } else {
      control = `<input type="${f.type}" id="${id}" name="${f.id}" placeholder="${esc(f.placeholder || '')}" ${f.required ? 'required' : ''} />`;
    }
    return `<label class="field" for="${id}">${label}${control}${hint}<span class="field-err" data-err="${f.id}"></span></label>`;
  }).join('');

  // предзаполним дату будущего на видео
  const fd = $('#f-futureDate');
  if (fd && !fd.value) {
    const y = new Date().getFullYear() + 5;
    fd.value = `14 июня ${y}`;
  }

  $('#upsells').innerHTML = p.upsells.map((u) => `
    <label class="upsell" data-upsell="${u.id}">
      <input type="checkbox" value="${u.id}" />
      <span class="upsell-body"><b>${esc(u.name)}</b><span>${esc(u.desc)}</span></span>
      <span class="upsell-price">+${fmtRub(u.price)}</span>
    </label>`).join('');

  $$('.upsell input').forEach((cb) => {
    cb.addEventListener('change', () => {
      const id = cb.closest('.upsell').dataset.upsell;
      cb.checked ? state.selectedUpsells.add(id) : state.selectedUpsells.delete(id);
      cb.closest('.upsell').classList.toggle('on', cb.checked);
      syncTotals();
    });
  });

  syncTotals();
}

function syncTotals() {
  const t = total();
  $('#pay-amount').textContent = fmtRub(t.sum);
  $('#pay-breakdown').textContent = t.up ? `включая допы на ${fmtRub(t.up)}` : 'всё включено';
  $('#flow-summary').innerHTML = `
    <div class="fs-row"><span>Тариф</span><b>${esc(state.product.tariff.name)}</b></div>
    <div class="fs-row"><span>Слот</span><b>${humanDate(state.date)}</b></div>
    ${upsellList().map((u) => `<div class="fs-row"><span>+ ${esc(u.name)}</span><b>${fmtRub(u.price)}</b></div>`).join('')}
    <div class="fs-total"><span>Итого</span><b>${fmtRub(t.sum)}</b></div>`;
}

// ---------- валидация ----------
function collectBrief() {
  const data = {};
  let ok = true;
  $$('#brief-fields .field').forEach((field) => {
    const input = field.querySelector('input, select, textarea');
    const err = field.querySelector('.field-err');
    const name = input.name;
    const required = input.required;
    const val = input.value.trim();
    err.textContent = '';
    field.classList.remove('invalid');
    if (required && !val) {
      err.textContent = 'Заполните это поле';
      field.classList.add('invalid');
      ok = false;
      return;
    }
    if (input.type === 'email' && val && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(val)) {
      err.textContent = 'Похоже, в адресе опечатка';
      field.classList.add('invalid');
      ok = false;
      return;
    }
    data[name] = val;
  });

  const email = $('#buyer-email');
  const emailErr = $('[data-err="buyerEmail"]');
  if (!email.value.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.value.trim())) {
    emailErr.textContent = 'Нужен e-mail — на него придёт сценарий и готовое видео';
    email.closest('.field').classList.add('invalid');
    ok = false;
  } else {
    emailErr.textContent = '';
    email.closest('.field').classList.remove('invalid');
  }

  const agree = $('#agree');
  const agreeErr = $('[data-err="agree"]');
  if (!agree.checked) {
    agreeErr.textContent = 'Без согласия нельзя принять оплату';
    ok = false;
  } else agreeErr.textContent = '';

  return { ok, data };
}

// ---------- шаги ----------
function setStep(n) {
  $$('.flow-step').forEach((s) => { s.hidden = s.id !== `step-${n}`; });
  $$('#crumbs li').forEach((li) => {
    const step = Number(li.dataset.step);
    li.classList.toggle('on', step === n);
    li.classList.toggle('done', step < n);
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function createOrder(brief, buyer) {
  const t = total();
  const res = await fetch('/api/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      date: state.date,
      brief,
      buyerEmail: buyer.email,
      buyerPhone: buyer.phone,
      upsells: upsellList().map((u) => ({ id: u.id, name: u.name, price: u.price })),
    }),
  });
  const json = await res.json();
  if (!res.ok) {
    const map = {
      SLOT_FULL: 'На этот день места кончились, пока вы заполняли бриф. Вернитесь и выберите другую дату.',
      VALIDATION: json.error || 'Проверьте поля брифа.',
    };
    throw new Error(map[json.error] || 'Не получилось создать заказ. Попробуйте ещё раз.');
  }
  return json.order;
}

async function startPayment(order) {
  const res = await fetch(`/api/orders/${order.id}/pay`, { method: 'POST' });
  const json = await res.json();
  if (!res.ok) throw new Error('Платёжный шлюз не ответил. Попробуйте ещё раз.');
  return json;
}

function upsArr(o) {
  if (Array.isArray(o.upsells)) return o.upsells;
  try { return JSON.parse(o.upsells || '[]'); } catch { return []; }
}

function renderReceipt(order) {
  const ups = upsArr(order);
  $('#receipt').innerHTML = `
    <div class="r-title">чек · ${esc(order.number)}</div>
    <div class="r-row"><span>Получатель</span><b>${esc(order.recipient || '—')}</b></div>
    <div class="r-row"><span>Повод</span><b>${esc(order.occasion || '—')}</b></div>
    <div class="r-row"><span>Дата в видео</span><b>${esc(order.futureDate || '—')}</b></div>
    <div class="r-row"><span>Слот</span><b>${esc(humanDate(order.giftDate))}</b></div>
    <div class="r-sep"></div>
    <div class="r-row"><span>${esc(state.product.tariff.name)}</span><b>${fmtRub(order.baseAmount)}</b></div>
    ${ups.map((u) => `<div class="r-row"><span>+ ${esc(u.name)}</span><b>${fmtRub(u.price)}</b></div>`).join('')}
    <div class="r-sep"></div>
    <div class="r-row"><span><b>Итого</b></span><b>${fmtRub(order.amount)}</b></div>
    ${order.note ? `<div class="r-sep"></div><div class="r-row"><span>Пожелание</span><b>${esc(order.note)}</b></div>` : ''}`;
}

// ---------- события ----------
$('#brief-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const { ok, data } = collectBrief();
  if (!ok) return;

  const btn = $('#to-pay');
  btn.disabled = true;
  btn.textContent = 'Создаём заказ…';

  try {
    const buyer = { email: $('#buyer-email').value.trim(), phone: $('[name="buyerPhone"]').value.trim() };
    const order = await createOrder(data, buyer);
    state.order = order;

    const pay = await startPayment(order);
    state.ref = pay.ref;
    state.demoToken = pay.demoToken || null;

    $('#pay-order-number').textContent = `№ ${order.number}`;
    $('#row-base').textContent = fmtRub(order.baseAmount);
    $('#row-upsells').innerHTML = upsArr(order)
      .map((u) => `<div class="pay-card-row"><span>+ ${esc(u.name)}</span><b>${fmtRub(u.price)}</b></div>`).join('');
    $('#row-total').textContent = fmtRub(order.amount);
    $('#qr-img').src = pay.qr;
    $('#qr-ref').textContent = `платёж ${pay.ref}`;
    $('#confirm-link').href = pay.confirmUrl;
    renderReceipt(order);

    setStep(2);
  } catch (err) {
    alert(err.message);
  } finally {
    btn.disabled = false;
    btn.innerHTML = 'Перейти к оплате <span class="arrow">→</span>';
  }
});

$$('.pay-method').forEach((b) => {
  b.addEventListener('click', () => {
    $$('.pay-method').forEach((x) => x.classList.toggle('on', x === b));
    state.method = b.dataset.method;
  });
});

$('#simulate-pay').addEventListener('click', async () => {
  const btn = $('#simulate-pay');
  btn.disabled = true;
  btn.textContent = 'Банк подтверждает…';
  try {
    const res = await fetch(`/api/orders/${state.order.id}/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: state.ref, demoToken: state.demoToken, method: state.method }),
    });
    if (!res.ok) throw new Error('Не удалось подтвердить платёж');
    const order = await res.json();

    $('#done-number').textContent = `№ ${order.number}`;
    $('#done-email').textContent = order.buyerEmail || order.buyer_email;
    $('#done-gift-link').href = `/g/${order.token}`;
    $('#done-row-number').textContent = order.number;
    $('#done-row-date').textContent = humanDate(order.giftDate);
    $('#done-row-amount').textContent = fmtRub(order.amount);
    const eta = new Date();
    eta.setDate(eta.getDate() + state.product.leadDays);
    $('#done-row-eta').textContent = eta.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
    setStep(3);

    if (inIframe()) parent.postMessage({ type: 'giftos:paid', number: order.number }, location.origin);
  } catch (err) {
    alert(err.message);
    btn.disabled = false;
    btn.innerHTML = 'Я оплатил (демо) <span class="arrow">→</span>';
  }
});

function inIframe() { try { return window.self !== window.top; } catch { return true; } }

// ---------- init ----------
(async function init() {
  const r = await fetch('/api/product');
  state.product = await r.json();
  renderBrief();

  // если слот заняли, пока бриф заполняли — честно скажем
  const s = await fetch('/api/slots?days=1&date=' + encodeURIComponent(state.date)).then((x) => x.json());
  const info = s.slots.find((x) => x.date === state.date);
  if (!info || info.left === 0) {
    $('#flow-slot').textContent = 'мест нет';
    $('#to-pay').disabled = true;
    $('#to-pay').textContent = 'На этот день мест нет';
    $('#pay-breakdown').textContent = 'вернитесь и выберите другую дату';
  }
})();

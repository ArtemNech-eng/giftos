// GiftOS — лендинг: слоты, контент из конфига, запуск оформления.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const fmtRub = (n) => new Intl.NumberFormat('ru-RU').format(n) + ' ₽';
const DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const MONTH = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

let state = { product: null, slots: [], selectedDate: null };

function humanDate(key) {
  const d = new Date(key + 'T00:00:00');
  return `${DOW[d.getDay()]}, ${d.getDate()} ${MONTH[d.getMonth()]}`;
}

function isToday(key) {
  return key === new Date().toISOString().slice(0, 10);
}

async function loadProduct() {
  const r = await fetch('/api/product');
  state.product = await r.json();
  const p = state.product;

  // что входит
  $('#included').innerHTML = p.tariff.includes.map((i) => `<li>${esc(i)}</li>`).join('');
  // отзывы
  $('#reviews').innerHTML = p.socialProof.map((r) => `
    <article class="review">
      <div class="stars">★★★★★</div>
      <p>«${esc(r.text)}»</p>
      <footer>${esc(r.name)} · ${esc(r.city)}</footer>
    </article>`).join('');
  // faq
  $('#faq').innerHTML = p.faq.map((f) => `
    <details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join('');
  // цена
  $('#checkout-price').textContent = fmtRub(p.tariff.price);
}

async function loadSlots() {
  const r = await fetch('/api/slots?days=7');
  const data = await r.json();
  state.slots = data.slots;

  const firstOpen = data.slots.find((s) => s.left > 0);
  if (!state.selectedDate || !data.slots.some((s) => s.date === state.selectedDate && s.left > 0)) {
    state.selectedDate = firstOpen ? firstOpen.date : null;
  }

  const list = $('#slot-list');
  list.innerHTML = data.slots.map((s) => {
    const d = new Date(s.date + 'T00:00:00');
    const day = isToday(s.date) ? 'сегодня' : `${DOW[d.getDay()]}, ${d.getDate()} ${MONTH[d.getMonth()].slice(0, 3)}`;
    return `
      <button class="slot" role="option" data-date="${s.date}"
        aria-selected="${s.date === state.selectedDate}"
        ${s.left === 0 ? 'disabled' : ''}>
        <span class="slot-day">
          <span class="slot-dow">${esc(day)}</span>
          <span class="slot-date">${s.date}</span>
        </span>
        <span class="slot-left ${s.left === 0 ? 'none' : ''}">
          ${s.left === 0 ? 'мест нет' : `${s.left} из ${data.dailyCap}`}
        </span>
      </button>`;
  }).join('');

  $$('.slot', list).forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedDate = btn.dataset.date;
      $$('.slot', list).forEach((b) => b.setAttribute('aria-selected', String(b.dataset.date === state.selectedDate)));
      syncCtaLabel();
    });
  });

  // счётчики
  const todayLeft = data.slots[0]?.left ?? 0;
  const pill = $('#slot-pill');
  $('#slot-text').textContent = todayLeft > 0
    ? `сегодня свободно ${todayLeft} из ${data.dailyCap}`
    : `на сегодня мест нет · есть слоты на завтра`;
  pill.classList.toggle('low', todayLeft > 0 && todayLeft <= 1);
  pill.classList.toggle('full', todayLeft === 0);

  $('#hero-slots').innerHTML = `<b>${todayLeft}</b><span>свободно сегодня</span>`;
  $('#final-left').textContent = String(todayLeft);
  $('#slots-week-label').textContent = `${data.slots[0].date} → ${data.slots.at(-1).date}`;

  syncCtaLabel();
}

function syncCtaLabel() {
  const btn = $('#start-order');
  const open = state.slots.some((s) => s.date === state.selectedDate && s.left > 0);
  btn.disabled = !open;
  btn.innerHTML = open
    ? `Забронировать на ${humanDate(state.selectedDate)} <span class="arrow">→</span>`
    : `В эти дни мест нет — выберите другой <span class="arrow">→</span>`;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ---- модалка с чекаутом ----
const modal = $('#modal');
const frame = $('#modal-frame');

function openCheckout() {
  if (!state.selectedDate) return;
  frame.src = `/order.html?date=${encodeURIComponent(state.selectedDate)}`;
  modal.hidden = false;
  document.body.style.overflow = 'hidden';
}

function closeCheckout() {
  modal.hidden = true;
  frame.src = 'about:blank';
  document.body.style.overflow = '';
  loadSlots(); // слот мог только что занять
}

$('#start-order').addEventListener('click', openCheckout);
$('#modal-close').addEventListener('click', closeCheckout);
modal.addEventListener('click', (e) => { if (e.target === modal) closeCheckout(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) closeCheckout(); });

// если внутри iframe успешно оплатили — обновим слоты и покажем ссылку
window.addEventListener('message', (e) => {
  if (e.origin !== location.origin) return;
  if (e.data?.type === 'giftos:paid') {
    closeCheckout();
    loadSlots();
  }
});

// онлайн-обновление раз в 45 сек, чтобы счётчик не врал
setInterval(loadSlots, 45_000);

loadProduct().catch(console.error);
loadSlots().catch(console.error);

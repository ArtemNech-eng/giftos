import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// изолированная БД на прогон
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'giftos-test-'));
process.env.GIFTOS_DATA_DIR = tmp;
process.env.PORT = '0';
process.env.PAYMENTS = 'demo';

const { server } = await import('../server/index.js');
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

const brief = {
  recipient: 'Таня',
  occasion: 'День рождения',
  futureDate: '14 июня 2031',
  dream: 'открыть пекарню у моря',
  details: 'собака Бублик',
  tone: 'Тёплый и трогательный',
  deliverTo: 'tanya@mail.ru',
};

const post = (p, body) => fetch(base + p, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});
const today = () => new Date().toISOString().slice(0, 10);

async function buy({ date = today(), upsells = [], email = 'buyer@mail.ru' } = {}) {
  const r = await post('/api/orders', { date, brief, buyerEmail: email, upsells });
  const body = await r.json();
  return { status: r.status, body };
}

test('каталог и слоты отдаются', async () => {
  const p = await fetch(base + '/api/product').then((r) => r.json());
  assert.equal(p.tariff.price, 10000);
  assert.equal(p.dailyCap, 3);
  assert.ok(p.briefFields.length >= 5);

  const s = await fetch(base + '/api/slots?days=7').then((r) => r.json());
  assert.equal(s.slots.length, 7);
  assert.ok(s.slots.every((x) => x.left === 3));
});

test('заказ → оплата → конверт, чек считается с допами', async () => {
  const { status, body } = await buy({ upsells: [{ id: 'express' }] });
  assert.equal(status, 200);
  const order = body.order;
  assert.equal(order.amount, 14900);
  assert.equal(order.status, 'draft');
  assert.ok(order.token);

  const pay = await post(`/api/orders/${order.id}/pay`, {}).then((r) => r.json());
  assert.ok(pay.ref.startsWith('pay_'));
  assert.ok(pay.qr.startsWith('data:image/png;base64,'));
  assert.ok(pay.confirmUrl.includes(order.id));

  const paidRes = await post(`/api/orders/${order.id}/confirm`, {
    ref: pay.ref, demoToken: pay.demoToken, method: 'sbp',
  });
  assert.equal(paidRes.status, 200);
  const paid = await paidRes.json();
  assert.equal(paid.status, 'paid');

  const gift = await fetch(`${base}/api/gift/${paid.token}`).then((r) => r.json());
  assert.equal(gift.recipient, 'Таня');
  assert.equal(gift.futureDate, '14 июня 2031');
  assert.equal(gift.delivered, false);
});

test('нельзя создать 4-й оплаченный заказ на один день', async () => {
  // в предыдущем тесте уже 1 оплачен
  // в первом тесте создан черновик на сегодня, но он не занимает слот.
  // Занимаем оставшиеся два и проверяем, что четвёртый оплаченный не пройдёт.
  for (let i = 0; i < 2; i++) {
    const b = await buy();
    assert.equal(b.status, 200);
    const pay = await post(`/api/orders/${b.body.order.id}/pay`, {}).then((r) => r.json());
    const paid = await post(`/api/orders/${b.body.order.id}/confirm`, {
      ref: pay.ref, demoToken: pay.demoToken, method: 'sbp',
    });
    assert.equal(paid.status, 200);
  }

  const b4 = await buy();
  assert.equal(b4.status, 409);
  assert.equal(b4.body.error, 'SLOT_FULL');
});

test('неоплаченные черновики не занимают слот', async () => {
  const next = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const a = await buy({ date: next });
  assert.equal(a.status, 200);
  const slots = await fetch(`${base}/api/slots?days=2`).then((r) => r.json());
  assert.equal(slots.slots[1].left, 3, 'черновик не должен уменьшать счётчик');
});

test('валидация: email и обязательные поля брифа', async () => {
  const badEmail = await post('/api/orders', { date: today(), brief, buyerEmail: 'nope' });
  assert.equal(badEmail.status, 400);

  const missing = await post('/api/orders', {
    date: today(), brief: { ...brief, recipient: '' }, buyerEmail: 'ok@mail.ru',
  });
  assert.equal(missing.status, 400);
  assert.equal((await missing.json()).error, 'VALIDATION');
});

test('подтверждение без демо-подписи отклоняется', async () => {
  const { body } = await buy({ date: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10) });
  const pay = await post(`/api/orders/${body.order.id}/pay`, {}).then((r) => r.json());
  const res = await post(`/api/orders/${body.order.id}/confirm`, { ref: pay.ref, demoToken: 'подделка' });
  assert.equal(res.status, 403);
});

test('вебхук без корректной подписи отклоняется', async () => {
  const r = await fetch(base + '/api/payments/webhook', {
    method: 'POST', body: '{"type":"payment.succeeded"}',
  });
  assert.equal(r.status, 403);
});

test('страница подарка не отдаёт неоплаченный заказ', async () => {
  const { body } = await buy({ date: new Date(Date.now() + 4 * 86400000).toISOString().slice(0, 10) });
  const r = await fetch(`${base}/api/gift/${body.order.token}`);
  assert.equal(r.status, 404);
});

test('статусы производства двигаются только у оплаченного', async () => {
  const list = await fetch(base + '/api/orders').then((r) => r.json());
  const paid = list.orders.find((o) => o.status === 'paid');
  const res = await post(`/api/orders/${paid.id}/status`, { status: 'in_production' });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).status, 'in_production');

  const draft = list.orders.find((o) => o.status === 'draft');
  if (draft) {
    const bad = await post(`/api/orders/${draft.id}/status`, { status: 'in_production' });
    assert.equal(bad.status, 409);
  }
});

test('KPI-статистика считает выручку дня', async () => {
  const s = await fetch(base + '/api/stats').then((r) => r.json());
  assert.equal(s.todaySales, 3);
  assert.equal(s.todayLeft, 0);
  assert.ok(s.todayRevenue >= 30000);
});

test('статик и роутинг страниц', async () => {
  for (const [p, type] of [
    ['/', 'text/html'],
    ['/order.html', 'text/html'],
    ['/admin.html', 'text/html'],
    ['/styles.css', 'text/css'],
    ['/app.js', 'text/javascript'],
    ['/media/poster.jpg', 'image/jpeg'],
  ]) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200, p);
    assert.ok(r.headers.get('content-type').startsWith(type), p);
  }
  const g = await fetch(base + '/g/whatever');
  assert.equal(g.status, 200);
});

test('нет выхода за пределы public (path traversal)', async () => {
  const r = await fetch(base + '/../package.json');
  const text = await r.text();
  assert.ok(!text.includes('"dependencies"'), 'сервер не должен отдавать package.json');
});

test.after(() => {
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

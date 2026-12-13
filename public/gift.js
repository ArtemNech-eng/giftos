// GiftOS — персональная страница-конверт для получателя.
const $ = (s) => document.querySelector(s);
const token = location.pathname.split('/').filter(Boolean).pop();

const TONE_LINES = {
  'Тёплый и трогательный': (n, d) => `${n}, к ${d} ты уже там, куда мысленно уходишь в трудные дни. Никто тебе этого не дарил — ты сам дошёл.`,
  'Смешной': (n, d) => `${n}, к ${d} ты наконец перестал говорить «я только попробую». Теперь это твоя работа, и она тебе идёт.`,
  'Торжественный': (n, d) => `${n}. Эта запись сделана ${d}. Год, когда всё, во что ты верил, стало просто фактом.`,
  'Как документальный фильм': (n, d) => `Фрагмент интервью. ${n}. Дата съёмки: ${d}. Место: жизнь, которая получилась.`,
};

async function init() {
  try {
    const r = await fetch(`/api/gift/${encodeURIComponent(token)}`);
    if (!r.ok) throw new Error('not found');
    const g = await r.json();

    document.title = `${g.recipient || 'Вам'} — запись из будущего`;
    $('#gift-title').innerHTML = `Для ${esc(g.recipient || 'вас')}<br /><em>запись из будущего</em>`;
    $('#gift-date').textContent = `● АРХИВ · ${g.futureDate || '—'}`;
    $('#gift-recipient').textContent = g.occasion ? `${g.occasion} · персональная запись` : 'персональная запись';
    $('#gift-to').textContent = `кому: ${g.recipient || '—'}`;
    $('#gift-headline').innerHTML = g.occasion === 'Свадьба'
      ? 'Запись к вашей свадьбе.<br />Из года, когда всё сбылось.'
      : 'Одна запись.<br />Совсем скоро.';

    const line = (TONE_LINES[g.tone] || TONE_LINES['Тёплый и трогательный'])(
      g.recipient || 'Вы',
      g.futureDate || 'несколько лет спустя',
    );
    const dream = g.dream
      ? ` ${cap(g.dream.replace(/\.$/, ''))} — уже не мечта, а расписание дня.`
      : '';
    $('#gift-note').textContent = line + dream;

    const eta = new Date(g.eta);
    $('#gift-eta').textContent = g.delivered
      ? 'Видео готово. Нажмите, чтобы открыть.'
      : `Премьера: ${eta.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}. Пока — конверт.`;
    $('#gift-foot').textContent = `заказ ${g.number} · подарок от ${maskEmail(g.buyerEmail)}`;

    $('#gift-open').addEventListener('click', () => {
      $('#gift-open').textContent = g.delivered
        ? 'Открываем запись…'
        : 'Премьера ещё не наступила — мы пришлём письмо';
      if (g.delivered) {
        // здесь в продакшене — плеер с готовым видео (Mux/Cloudflare Stream/Vimeo)
        $('#gift-envelope-note');
      }
    });
  } catch {
    document.title = 'Конверт не найден — GiftOS';
    $('.gift-inner').innerHTML = `
      <div class="gift-envelope" style="margin-top:2rem">
        <span class="to">конверт не найден</span>
        <h2>Ссылка устарела<br />или была скопирована с ошибкой.</h2>
        <p class="micro" style="color: rgba(246,241,232,0.55)">Попросите отправителя прислать ссылку ещё раз — она уникальна для каждого подарка.</p>
        <a class="btn btn-primary" href="/">На главную</a>
      </div>`;
  }
}

function cap(s) {
  const t = String(s).trim();
  return t ? t[0].toUpperCase() + t.slice(1) : t;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function maskEmail(e) {
  if (!e) return '—';
  const [u, d] = e.split('@');
  return `${u.slice(0, 2)}***@${d || ''}`;
}

init();

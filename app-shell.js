(() => {
  let promptEvent = null;
  const buttons = [...document.querySelectorAll('[data-app-install]')];
  const messages = [...document.querySelectorAll('[data-app-install-status]')];
  const standalone = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  function update() {
    for (const button of buttons) button.hidden = !promptEvent || standalone();
    for (const message of messages) message.textContent = standalone()
      ? 'Приложение открыто в отдельном окне.'
      : 'Если кнопки установки нет: на iPhone в Safari нажмите «Поделиться» → «На экран Домой»; на Android откройте меню браузера и выберите «Установить приложение» или «Добавить на главный экран». Доступность зависит от браузера.';
  }
  window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); promptEvent = event; update(); });
  window.addEventListener('appinstalled', () => { promptEvent = null; update(); });
  for (const button of buttons) button.addEventListener('click', async () => {
    if (!promptEvent) return;
    const pending = promptEvent; promptEvent = null; update();
    try { await pending.prompt(); await pending.userChoice; } catch { /* The browser may cancel installation. */ }
  });
  update();
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('./service-worker.js').catch(() => {});
  }
})();

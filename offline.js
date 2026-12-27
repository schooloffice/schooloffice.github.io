(function () {
  'use strict';

  const STATUS_READY = 'Працює офлайн';
  const STATUS_NOT_READY = 'Офлайн недоступний';
  const SAVE_SETTLE_MS = 700;
  const UPDATE_TIMEOUT_MS = 15000;
  const isEditor = () => !!document.body?.dataset.officeService;
  let currentRegistration = null;
  // Сторінку завантажено під керуванням service worker: його зміна означає іншу версію файлів.
  const loadedWithWorker = !!navigator.serviceWorker?.controller;
  let updating = false;
  // Чи торкався користувач сторінки: до першої дії її можна перезавантажити, нічого не втративши.
  let touched = false;
  ['pointerdown', 'touchstart', 'wheel', 'keydown', 'input', 'change', 'paste', 'drop'].forEach(type => {
    window.addEventListener(type, () => { touched = true; }, { capture: true, passive: true });
  });

  function workerPath() {
    const url = new URL('sw.js', window.location.href);
    if (/\/(text|tables|paint|slides|flowcharts|vector)\//.test(window.location.pathname)) {
      url.pathname = url.pathname.replace(/\/(text|tables|paint|slides|flowcharts|vector)\/sw\.js$/, '/sw.js');
    }
    return url.pathname;
  }

  function dispatchOfflineError(operation, error) {
    const message = error?.message || String(error || 'offline-error');
    console.error(`Offline ${operation} failed:`, error);
    window.dispatchEvent(new CustomEvent('office:offline-error', {
      detail: { operation, message }
    }));
  }

  function statusBadge() {
    let badge = document.querySelector('[data-office-offline-status]');
    if (badge) return badge;
    badge = document.createElement('span');
    badge.className = 'office-offline-status';
    badge.dataset.officeOfflineStatus = '';
    badge.setAttribute('aria-live', 'polite');
    const host = document.querySelector('.office-statusbar') || document.querySelector('.hero-badges');
    if (host) host.appendChild(badge);
    else document.body.appendChild(badge);
    return badge;
  }

  function renderStatus(state, details = '') {
    const badge = statusBadge();
    badge.dataset.state = state;
    // Поки триває перевірка, показувати нема чого: важливий лише результат.
    badge.hidden = state === 'checking';
    badge.textContent = state === 'ready' ? STATUS_READY : state === 'checking' ? '' : STATUS_NOT_READY;
    badge.title = details;
  }

  function postToWorker(registration, type, worker = registration?.active || navigator.serviceWorker.controller) {
    if (!worker) return Promise.reject(new Error('service-worker-not-active'));
    return new Promise((resolve, reject) => {
      const channel = new MessageChannel();
      const timer = setTimeout(() => reject(new Error(`${type}-timeout`)), 10000);
      channel.port1.onmessage = event => {
        clearTimeout(timer);
        resolve(event.data);
      };
      worker.postMessage({ type }, [channel.port2]);
    });
  }

  function pageIsReady(status) {
    const app = document.body?.dataset.officeService;
    return app && status?.editors?.[app]
      ? status.editors[app].ready
      : status?.ready === true;
  }

  function missingSummary(status) {
    const app = document.body?.dataset.officeService;
    const missing = app && status?.editors?.[app]
      ? status.editors[app].missing
      : Object.values(status?.editors || {}).flatMap(editor => editor.missing || []);
    return [...new Set(missing || [])].slice(0, 8).join(', ');
  }

  async function checkStatus() {
    if (!currentRegistration) throw new Error('service-worker-not-registered');
    const status = await postToWorker(currentRegistration, 'CHECK_OFFLINE_STATUS');
    renderStatus(pageIsReady(status) ? 'ready' : 'error', missingSummary(status));
    window.dispatchEvent(new CustomEvent('office:offline-status', { detail: status }));
    return status;
  }

  async function retryOfflineCache() {
    if (!currentRegistration) throw new Error('service-worker-not-registered');
    renderStatus('checking');
    try {
      const status = await postToWorker(currentRegistration, 'RETRY_OFFLINE_CACHE');
      renderStatus(pageIsReady(status) ? 'ready' : 'error', missingSummary(status));
      window.dispatchEvent(new CustomEvent('office:offline-status', { detail: status }));
      return status;
    } catch (error) {
      dispatchOfflineError('retry', error);
      renderStatus('error', error.message);
      throw error;
    }
  }

  // Нова версія вже встановлена й чекає. На головній її вмикаємо одразу, якщо редактори закрито.
  // У редакторі — теж, поки користувач нічого не зробив; далі вирішує він, бо сторінка перезавантажиться.
  function offerUpdate() {
    if (!isEditor() || document.querySelector('[data-office-update]')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'office-update-button';
    button.dataset.officeUpdate = '';
    button.textContent = 'Оновити';
    button.title = 'Є нова версія Офіс ПЛЮС';
    button.setAttribute('aria-label', 'Є нова версія Офіс ПЛЮС. Оновити');
    button.addEventListener('click', applyUpdate);
    statusBadge().after(button);
  }

  // true — сторінка перезавантажується в новій версії. Інакше лишається кнопка «Оновити».
  async function updateUntouchedPage(registration) {
    const waiting = registration.waiting;
    if (!isEditor() || !waiting || touched || updating) return false;
    updating = true;
    const focused = document.activeElement;
    document.body.inert = true;
    try {
      const changed = workerChanged();
      const answer = await postToWorker(registration, 'ACTIVATE_UPDATE', waiting);
      if (answer.activated && await changed) {
        window.OfficeStorage.reloadPage();
        return true;
      }
    } catch (error) {
      dispatchOfflineError('update', error);
    }
    updating = false;
    document.body.inert = false;
    focused?.focus?.({ preventScroll: true });
    return false;
  }

  async function updateOrOffer(registration) {
    if (await updateUntouchedPage(registration)) return true;
    offerUpdate();
    return false;
  }

  function watchForUpdate(registration) {
    const watch = worker => worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed' && registration.active) updateOrOffer(registration);
    });
    watch(registration.installing);
    registration.addEventListener('updatefound', () => watch(registration.installing));
  }

  function notify(title, message) {
    return window.OfficeStorage.confirmAction({ title, message, confirmText: 'Зрозуміло', cancelText: '', danger: false });
  }

  function workerChanged() {
    return new Promise(resolve => {
      const timer = setTimeout(() => resolve(false), UPDATE_TIMEOUT_MS);
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        clearTimeout(timer);
        resolve(true);
      }, { once: true });
    });
  }

  async function applyUpdate() {
    if (updating) return;
    updating = true;
    try {
      const agreed = await window.OfficeStorage.confirmAction({
        title: 'Оновити Офіс ПЛЮС?',
        message: 'Чернетку буде збережено, і документ відкриється знову в новій версії. Скасувати попередні дії (Ctrl+Z) після цього не вийде.',
        confirmText: 'Оновити',
        cancelText: 'Пізніше',
        danger: false
      });
      if (!agreed) return;
      // Поки чернетка зберігається, нових правок не приймаємо: вони б до неї не потрапили.
      document.body.inert = true;
      await new Promise(resolve => setTimeout(resolve, SAVE_SETTLE_MS));
      if (!(await window.OfficeStorage.flushAll())) {
        document.body.inert = false;
        await notify('Оновлення відкладено', 'Чернетку не вдалося зберегти. Завантажте документ файлом, закрийте цю вкладку й відкрийте редактор знову.');
        return;
      }
      const waiting = currentRegistration?.waiting;
      if (waiting) {
        const changed = workerChanged();
        const answer = await postToWorker(currentRegistration, 'ACTIVATE_UPDATE', waiting);
        if (!answer.activated) {
          document.body.inert = false;
          await notify('Спершу закрийте інші вкладки', `Закрийте інші вкладки редакторів Офіс ПЛЮС (відкрито: ${answer.otherEditors}) і натисніть «Оновити» ще раз.`);
          return;
        }
        if (!(await changed)) throw new Error('update-activation-timeout');
      }
      window.OfficeStorage.reloadPage();
    } catch (error) {
      document.body.inert = false;
      dispatchOfflineError('update', error);
      await notify('Не вдалося оновити', 'Документ лишився відкритим. Спробуйте ще раз або закрийте всі вкладки Офіс ПЛЮС і відкрийте їх знову.');
    } finally {
      updating = false;
    }
  }

  async function bootOffline() {
    if (!('serviceWorker' in navigator) || !/^https?:$/.test(window.location.protocol)) {
      renderStatus('error', 'Service Worker недоступний у цьому середовищі.');
      return null;
    }
    renderStatus('checking');
    try {
      currentRegistration = await navigator.serviceWorker.register(workerPath());
      const ready = await navigator.serviceWorker.ready;
      currentRegistration = ready || currentRegistration;
      watchForUpdate(currentRegistration);
      if (currentRegistration.waiting && await updateOrOffer(currentRegistration)) return null;
      // Лише одразу після відкриття головної, поки з неї ще не перейшли до редактора.
      if (!isEditor() && currentRegistration.waiting) await postToWorker(currentRegistration, 'ACTIVATE_UPDATE', currentRegistration.waiting);
      return await checkStatus();
    } catch (error) {
      dispatchOfflineError('registration', error);
      renderStatus('error', error.message);
      return null;
    }
  }

  // Сайт доступний за двома адресами, а чернетки браузера в кожної свої. На старій лише попереджаємо:
  // автоматичний перехід сховав би від учня незавершену роботу.
  const MAIN_ADDRESS = 'https://plus.itnauka.org';
  const OLD_HOST = 'schooloffice.github.io';
  const NOTICE_KEY = 'office_address_notice';

  function noticeClosed(close = false) {
    try {
      if (close) sessionStorage.setItem(NOTICE_KEY, 'closed');
      return sessionStorage.getItem(NOTICE_KEY) === 'closed';
    } catch {
      return close;
    }
  }

  function showAddressNotice(host = window.location.hostname) {
    if (host !== OLD_HOST || noticeClosed() || document.querySelector('[data-office-address-notice]')) return;
    const notice = document.createElement('aside');
    notice.className = 'office-address-notice';
    notice.dataset.officeAddressNotice = '';
    notice.setAttribute('aria-label', 'Нова адреса Офіс ПЛЮС');
    const text = document.createElement('p');
    text.textContent = isEditor()
      ? 'Офіс ПЛЮС тепер на plus.itnauka.org. Чернетки туди не переходять: збережіть документ у файл і відкрийте його за новою адресою.'
      : 'Офіс ПЛЮС тепер на plus.itnauka.org. Незавершена робота лишилася тут: відкрийте її в редакторі, збережіть у файл і продовжте за новою адресою.';
    const link = document.createElement('a');
    link.className = 'office-address-action office-address-primary';
    link.href = MAIN_ADDRESS + window.location.pathname.replace(/index\.html$/, '');
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'Відкрити нову адресу';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'office-address-action';
    close.dataset.officeAddressClose = '';
    close.textContent = 'Закрити';
    close.addEventListener('click', () => {
      noticeClosed(true);
      notice.remove();
    });
    const actions = document.createElement('div');
    actions.className = 'office-address-actions';
    if (isEditor()) {
      const save = document.createElement('button');
      save.type = 'button';
      save.className = 'office-address-action';
      save.dataset.officeAddressSave = '';
      save.textContent = 'Зберегти у файл';
      save.addEventListener('click', () => window.OfficeShell?.runCommand('save'));
      actions.append(save);
    }
    actions.append(link, close);
    notice.append(text, actions);
    document.body.appendChild(notice);
  }

  window.OfficeOffline = {
    checkStatus,
    retryOfflineCache,
    showAddressNotice,
    ready: null
  };

  function start() {
    showAddressNotice();
    window.OfficeOffline.ready = bootOffline();
  }
  navigator.serviceWorker?.addEventListener?.('controllerchange', () => {
    if (loadedWithWorker && !updating) offerUpdate();
    if (currentRegistration) window.OfficeOffline.ready = checkStatus().catch(error => {
      dispatchOfflineError('status', error);
      renderStatus('error', error.message);
      return null;
    });
  });
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
}());

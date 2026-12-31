(function () {
  'use strict';

  // 僅放正式環境 API 網址；測試環境網址絕不出現在公開程式碼中（僅於隱藏測試模式由管理者本機貼上）
  var PROD_API_URL =
    'https://script.google.com/macros/s/AKfycbzQM6N6pZcUcfr30OunDp91jIEX2QkRdi0FFn0aAhY1cB7JmqUlVTDYPr4zD6yTde2v/exec';

  var TEST_API_URL_KEY = 'punch_clock_test_api_url';
  var TOKEN_KEY_PREFIX = 'punch_clock_token_';
  var PENDING_TOKEN_KEY_PREFIX = 'punch_clock_pending_token_';
  var PENDING_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  var PENDING_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
  var API_TIMEOUT_MS = 25000;
  var IDB_NAME = 'punch_clock_db';
  var IDB_STORE = 'tokens';
  var APPS_SCRIPT_URL_RE = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/;
  var LOCATION_ACCURACY_THRESHOLD_M = 150;
  var LOCATION_SAMPLE_TIMEOUT_MS = 15000;
  var RETRY_QR_WINDOW_MS = 2 * 60 * 1000;

  var elScreen = document.getElementById('app-screen');
  var elTestBanner = document.getElementById('test-banner');
  var btnExitTest = document.getElementById('btn-exit-test');
  var elModalBackdrop = document.getElementById('modal-backdrop');
  var elModalTitle = document.getElementById('modal-title');
  var elModalBody = document.getElementById('modal-body');
  var elModalActions = document.getElementById('modal-actions');
  var manualMode =
    (document.body && document.body.getAttribute('data-entry') === 'manual') ||
    window.__PUNCH_CLOCK_MANUAL_MODE__ === true;
  var manualOverrides = null;
  var activeConfirmCleanup = null;

  function isManualMode() {
    return manualMode;
  }

  var state = {
    entryMode: document.body.getAttribute('data-entry') === 'url' ? 'url' : 'app',
    currentScreen: '',
    statusData: null,
    pendingQr: null,
    pendingQrScannedAt: 0,
    reapplyMode: false,
    roster: [],
    selectedStaffId: null,
    lastRetryFn: null,
    autoReturnTimer: null,
    geoWatchId: null,
    geoSampleTimer: null,
    cancelActiveGeo: null,
    mediaStream: null,
    scanTimer: null,
    isScanning: false,
    cameraSessionId: 0,
    barcodeDetector: null,
    useNativeDetector: false,
    offscreenCanvas: null,
    offscreenCtx: null,
    p1Seq: 0,
    p1StatusInFlight: null,
    p8Seq: 0,
    p8Active: false,
    p8Overlay: null,
    p8StatusInFlight: null,
    p8CardInFlight: null
  };

  // ===== 環境與測試模式管理 =====
  function getTestApiUrl() {
    if (isManualMode()) return '';
    try {
      var val = window.localStorage.getItem(TEST_API_URL_KEY) || '';
      return APPS_SCRIPT_URL_RE.test(val) ? val : '';
    } catch (_) {
      return '';
    }
  }

  function isTestMode() {
    return !!getTestApiUrl();
  }

  function getActiveEnvName() {
    return isTestMode() ? 'test' : 'prod';
  }

  function getActiveApiUrl() {
    return getTestApiUrl() || PROD_API_URL;
  }

  function syncTestBanner() {
    if (isManualMode() || !elTestBanner) return;
    if (isTestMode()) {
      elTestBanner.classList.remove('hidden');
    } else {
      elTestBanner.classList.add('hidden');
    }
  }

  if (btnExitTest && !isManualMode()) {
    btnExitTest.addEventListener('click', function () {
      // 切回正式環境只移除測試網址設定，絕不刪除正式或測試的通行碼
      try {
        window.localStorage.removeItem(TEST_API_URL_KEY);
      } catch (_) {}
      syncTestBanner();
      state.statusData = null;
      state.p1StatusInFlight = null;
      state.p8StatusInFlight = null;
      state.p8CardInFlight = null;
      state.pendingQr = null;
      state.reapplyMode = false;
      enterP1();
    });
  }

  // ===== 通行碼雙重儲存（localStorage + IndexedDB，正式與測試分開存放） =====
  function openTokenDb() {
    if (isManualMode()) return Promise.resolve(null);
    return new Promise(function (resolve) {
      if (!('indexedDB' in window)) {
        resolve(null);
        return;
      }
      try {
        var req = window.indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = function (ev) {
          var db = ev.target.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        };
        req.onsuccess = function (ev) {
          resolve(ev.target.result);
        };
        req.onerror = function () {
          resolve(null);
        };
      } catch (_) {
        resolve(null);
      }
    });
  }

  function idbGetToken(envName) {
    return openTokenDb().then(function (db) {
      if (!db) return '';
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(IDB_STORE, 'readonly');
          var req = tx.objectStore(IDB_STORE).get(envName);
          req.onsuccess = function () {
            resolve(typeof req.result === 'string' ? req.result : '');
          };
          req.onerror = function () {
            resolve('');
          };
        } catch (_) {
          resolve('');
        }
      });
    });
  }

  function idbSaveToken(envName, token) {
    return openTokenDb().then(function (db) {
      if (!db) return;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put(token, envName);
          tx.oncomplete = function () {
            resolve();
          };
          tx.onerror = function () {
            resolve();
          };
        } catch (_) {
          resolve();
        }
      });
    });
  }

  async function getStoredToken() {
    if (typeof window.__PUNCH_MOCK_API__ === 'function') return 'MOCK_PREVIEW_TOKEN';
    if (isManualMode()) return '';
    var envName = getActiveEnvName();
    var lsKey = TOKEN_KEY_PREFIX + envName;
    try {
      var fromLs = window.localStorage.getItem(lsKey) || '';
      if (fromLs) return fromLs;
    } catch (_) {}

    var fromIdb = await idbGetToken(envName);
    if (fromIdb) {
      try {
        window.localStorage.setItem(lsKey, fromIdb);
      } catch (_) {}
      return fromIdb;
    }
    return '';
  }

  async function saveStoredToken(token) {
    if (isManualMode()) return;
    var envName = getActiveEnvName();
    var lsKey = TOKEN_KEY_PREFIX + envName;
    try {
      window.localStorage.setItem(lsKey, token);
    } catch (_) {}
    await idbSaveToken(envName, token);

    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      try {
        await navigator.storage.persist();
      } catch (_) {}
    }
  }

  // ===== 待確認通行碼（SPEC v1.44 §6.4：32 bytes base64url，7 天內同人沿用，分環境存放） =====
  function generatePendingToken() {
    var bytes = new Uint8Array(32);
    if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
      window.crypto.getRandomValues(bytes);
    } else {
      for (var i = 0; i < 32; i++) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    var bin = '';
    for (var j = 0; j < bytes.length; j++) {
      bin += String.fromCharCode(bytes[j]);
    }
    return window.btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function getPendingTokenStorageKey() {
    return PENDING_TOKEN_KEY_PREFIX + getActiveEnvName();
  }

  function clearPendingToken() {
    if (isManualMode()) return;
    try {
      window.localStorage.removeItem(getPendingTokenStorageKey());
    } catch (_) {}
  }

  function readPendingTokenRecord() {
    if (isManualMode()) return null;
    try {
      var raw = window.localStorage.getItem(getPendingTokenStorageKey());
      if (!raw) return null;
      var rec = JSON.parse(raw);
      if (
        !rec ||
        typeof rec.token !== 'string' ||
        !PENDING_TOKEN_RE.test(rec.token) ||
        typeof rec.staffId !== 'string' ||
        !rec.staffId ||
        typeof rec.createdAt !== 'number'
      ) {
        clearPendingToken();
        return null;
      }
      if (Date.now() - rec.createdAt > PENDING_TOKEN_TTL_MS) {
        clearPendingToken();
        return null;
      }
      return rec;
    } catch (_) {
      clearPendingToken();
      return null;
    }
  }

  function getOrCreatePendingToken(staffId) {
    if (isManualMode()) return '';
    var sid = String(staffId || '').trim();
    var existing = readPendingTokenRecord();
    if (existing && existing.staffId === sid) {
      return existing.token;
    }
    var token = generatePendingToken();
    try {
      window.localStorage.setItem(
        getPendingTokenStorageKey(),
        JSON.stringify({ token: token, staffId: sid, createdAt: Date.now() })
      );
    } catch (_) {}
    return token;
  }

  // ===== 工具函式 =====
  function setTheme(theme) {
    if (!isManualMode()) {
      document.body.className = theme ? 'theme-' + theme : '';
    }
    if (elScreen) {
      elScreen.className = 'screen' + (theme ? ' ' + theme : '');
      if (isManualMode()) {
        elScreen.setAttribute('data-theme', theme || '');
      }
    }
  }

  function stopLocationWatch() {
    if (isManualMode()) return;
    if (state.geoSampleTimer !== null) {
      window.clearTimeout(state.geoSampleTimer);
      state.geoSampleTimer = null;
    }
    if (state.geoWatchId !== null) {
      var wid = state.geoWatchId;
      state.geoWatchId = null;
      try {
        if ('geolocation' in navigator && typeof navigator.geolocation.clearWatch === 'function') {
          navigator.geolocation.clearWatch(wid);
        }
      } catch (_) {}
    }
  }

  function cancelActiveP1() {
    state.p1Seq = (state.p1Seq || 0) + 1;
  }

  function clearTimersAndCamera(keepP8, keepP1) {
    if (isManualMode()) return;
    var isPageHideEvent = !!(keepP8 && typeof keepP8 === 'object');
    if (!keepP8) {
      cancelActiveP8();
    }
    if (!keepP1 && !isPageHideEvent) {
      cancelActiveP1();
    }
    if (!isPageHideEvent && typeof activeConfirmCleanup === 'function') {
      var confirmCleanup = activeConfirmCleanup;
      activeConfirmCleanup = null;
      confirmCleanup();
      closeModal();
    }
    if (state.autoReturnTimer) {
      window.clearTimeout(state.autoReturnTimer);
      state.autoReturnTimer = null;
    }
    if (typeof state.cancelActiveGeo === 'function') {
      var cancelFn = state.cancelActiveGeo;
      state.cancelActiveGeo = null;
      cancelFn();
    } else {
      stopLocationWatch();
    }
    stopCamera();
  }

  function vibrate(pattern) {
    if (isManualMode()) return;
    try {
      if (navigator && typeof navigator.vibrate === 'function') {
        navigator.vibrate(pattern);
      }
    } catch (_) {}
  }

  function delayMs(ms) {
    if (isManualMode()) return Promise.resolve();
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  /**
   * 產生 NO_LOCATION_PERMISSION 的畫面資料（含第一次失敗與重試仍失敗的差異）
   */
  function buildLocationDeniedViewModel(opts) {
    var o = opts || {};
    var isIOS = !!o.isIOS;
    var isStandalone = !!o.isStandalone;
    var isUrlEntry = o.entryMode === 'url' && !isStandalone;
    var isRetry = !!o.isRetry;

    var steps = buildLocationGuideSteps(isIOS, isStandalone, o.permissionState);
    if (!isRetry) {
      return {
        reason: '需要確認你的位置才能打卡',
        retryNotice: '',
        nextText: '請依序檢查以下定位設定：',
        steps: steps,
        btnLabel: '我已開啟，再試一次',
        btnMode: 'retry'
      };
    }

    var retryNotice = isStandalone
      ? '還是沒有取得位置。如果已經改好設定，請把「時序」App 從多工畫面滑掉後重新打開，再掃描一次。'
      : '還是沒有取得位置。如果已經改好設定，請關掉這個頁面，再重新掃描 QR Code。';

    var retrySteps = steps.slice(0, -1).concat(['完成後，點下方「重新掃描」。']);

    return {
      reason: '需要確認你的位置才能打卡',
      retryNotice: retryNotice,
      nextText: '你也可以再檢查以下定位設定：',
      steps: retrySteps,
      btnLabel: '重新掃描',
      btnMode: isUrlEntry ? 'hint_camera_rescan' : 'enter_p1'
    };
  }

  function isIOSDevice() {
    if (isManualMode() && manualOverrides && typeof manualOverrides.isIOS === 'boolean') {
      return manualOverrides.isIOS;
    }
    var ua = navigator.userAgent || '';
    return /iPhone|iPad|iPod/i.test(ua);
  }

  function isStandaloneMode() {
    if (isManualMode() && manualOverrides && typeof manualOverrides.isStandalone === 'boolean') {
      return manualOverrides.isStandalone;
    }
    try {
      if (window.navigator && window.navigator.standalone === true) return true;
      if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return true;
    } catch (_) {}
    return false;
  }

  function queryGeoPermissionState() {
    if (isManualMode()) return Promise.resolve('unknown');
    return new Promise(function (resolve) {
      try {
        if (navigator.permissions && typeof navigator.permissions.query === 'function') {
          navigator.permissions
            .query({ name: 'geolocation' })
            .then(function (res) {
              if (res && (res.state === 'denied' || res.state === 'prompt' || res.state === 'granted')) {
                resolve(res.state);
              } else {
                resolve('unknown');
              }
            })
            .catch(function () {
              resolve('unknown');
            });
          return;
        }
      } catch (_) {}
      resolve('unknown');
    });
  }

  /**
   * 依手機類型、是否為主畫面 App 與權限狀態，產生兩層定位開啟教學（SPEC v1.9 §6.3）
   * - Android Chrome 若 permissions.query 回 denied → 只顯示第 1 層（網站設定）
   * - 若回 granted（網站已允許仍被系統拒）→ 只顯示第 2 層（手機定位設定）
   * - iOS Safari 因無法明確區分網站設定拒絕與手機定位服務關閉，以及 prompt/unknown 時 → 兩層都列（第 1 層在前）
   */
  function buildLocationGuideSteps(isIOS, isStandalone, permissionState) {
    var siteStep = '';
    var deviceStep = '';

    if (isIOS) {
      siteStep = isStandalone
        ? '先打開 Safari 進入本網站，點網址列左邊「aA」（或頁面設定圖示）→「網站設定」→「位置」→ 選「詢問」或「允許」，再回到主畫面「時序」App。'
        : '點網址列左邊「aA」（或頁面設定圖示）→「網站設定」→「位置」→ 選「詢問」或「允許」。';
      deviceStep =
        '打開 iPhone「設定」→「隱私權與安全性」→「定位服務」確認已開啟 → 點「Safari 網站」選「使用 App 期間」，並開啟「準確位置」。';
    } else {
      siteStep = isStandalone
        ? '先打開 Chrome 進入本網站，點網址列左邊的設定圖示（或鎖頭）→「權限」（或「網站設定」）→「位置」→ 選「允許」，再回到主畫面「時序」App。'
        : '點網址列左邊的設定圖示（或鎖頭）→「權限」（或「網站設定」）→「位置」→ 選「允許」。';
      deviceStep =
        '打開手機「設定」→「位置」確認已開啟 →「應用程式權限」→「Chrome」選「僅在使用應用程式時允許」，並開啟「使用精確位置」。';
    }

    var retryStep = '完成後回到這個畫面，點下方「我已開啟，再試一次」。';
    var stateVal = String(permissionState || 'unknown');

    if (stateVal === 'granted') {
      return ['【手機的定位設定】' + deviceStep, retryStep];
    }
    if (!isIOS && stateVal === 'denied') {
      return ['【這個網站的定位設定】' + siteStep, retryStep];
    }
    return [
      '【第 1 層｜這個網站的定位設定】' + siteStep,
      '【第 2 層｜手機的定位設定】' + deviceStep,
      retryStep
    ];
  }

  function getSimplifiedDeviceDesc() {
    var ua = navigator.userAgent || '';
    var device = '手機';
    if (/iPhone/i.test(ua)) device = 'iPhone';
    else if (/iPad/i.test(ua)) device = 'iPad';
    else if (/Android/i.test(ua)) device = 'Android';
    else if (/Macintosh|Mac OS/i.test(ua)) device = 'Mac';
    else if (/Windows/i.test(ua)) device = 'Windows';

    var browser = '瀏覽器';
    if (/Line\//i.test(ua)) browser = 'LINE';
    else if (/CriOS|Chrome/i.test(ua) && !/Edg/i.test(ua)) browser = 'Chrome';
    else if (/EdgA|EdgiOS|Edg\//i.test(ua)) browser = 'Edge';
    else if (/FxiOS|Firefox/i.test(ua)) browser = 'Firefox';
    else if (/Safari/i.test(ua)) browser = 'Safari';

    return device + ' · ' + browser;
  }

  function formatDurationMinutes(minutes) {
    var m = Math.round(Number(minutes) || 0);
    if (m < 60) return m + ' 分鐘';
    var h = Math.floor(m / 60);
    var rem = m % 60;
    return rem === 0 ? h + ' 小時' : h + ' 小時 ' + rem + ' 分鐘';
  }

  function formatDisplayDate(dateStr, weekday) {
    var m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) {
      var now = new Date();
      var days = ['日', '一', '二', '三', '四', '五', '六'];
      return now.getMonth() + 1 + '/' + now.getDate() + '（' + days[now.getDay()] + '）';
    }
    return parseInt(m[2], 10) + '/' + parseInt(m[3], 10) + (weekday ? '（' + weekday + '）' : '');
  }

  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'className') node.className = attrs[k];
        else if (k === 'text') node.textContent = attrs[k];
        else if (k === 'disabled') {
          node.disabled = attrs[k] !== null && attrs[k] !== undefined && attrs[k] !== false;
        }
        else if (k.indexOf('on') === 0 && typeof attrs[k] === 'function') {
          if (!isManualMode()) {
            node.addEventListener(k.slice(2).toLowerCase(), attrs[k]);
          }
        } else if (attrs[k] !== null && attrs[k] !== undefined) {
          node.setAttribute(k, String(attrs[k]));
        }
      });
    }
    if (Array.isArray(children)) {
      children.forEach(function (child) {
        if (child === null || child === undefined) return;
        if (typeof child === 'string') node.appendChild(document.createTextNode(child));
        else node.appendChild(child);
      });
    }
    return node;
  }

  // 品牌跟著內容捲動。使用原本問候語的圖形，線條沿用文字顏色。
  function appendBrand(large) {
    var brand = el('div', { className: large ? 'brand brand-large' : 'brand' });
    brand.innerHTML = '<svg width="32" height="32" aria-hidden="true" viewBox="0 0 100 100" fill="currentColor"><g stroke="currentColor" fill="none" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"><path d="M50 10A40 40 0 1 0 90 50M50 22A28 28 0 1 0 78 50M50 34V50L80 20"/></g><circle cx="50" cy="50" r="6" fill="#D9AB51"/></svg>';
    brand.appendChild(el('span', { className: 'brand-zh', text: '時序' }));
    brand.appendChild(el('span', { className: 'brand-en', lang: 'en', text: 'In Rhythm' }));
    elScreen.appendChild(brand);
  }

  function appendCopyright() {
    elScreen.appendChild(el('div', { className: 'copyright-mark', text: '© JHTien' }));
  }

  function showModal(title, bodyText, buttons) {
    if (isManualMode() || !elModalBackdrop) return;
    elModalTitle.textContent = title;
    elModalBody.textContent = bodyText;
    elModalActions.textContent = '';
    buttons.forEach(function (cfg) {
      var b = el('button', {
        className: 'btn ' + (cfg.style || 'pri'),
        type: 'button',
        text: cfg.label,
        onClick: function () {
          closeModal();
          if (cfg.onClick) cfg.onClick();
        }
      });
      elModalActions.appendChild(b);
    });
    elModalBackdrop.classList.remove('hidden');
  }

  function closeModal() {
    if (elModalBackdrop) {
      elModalBackdrop.classList.add('hidden');
    }
  }

  function showMyCardPlaceholder() {
    showModal(
      '我的打卡卡片',
      '「我的打卡卡片」（P8）將於第 6 階段開放。目前第 4 階段提供打卡與綁定功能。',
      [{ label: '知道了', style: 'pri' }]
    );
  }

  function shiftMonthStr(ym, delta) {
    var m = String(ym || '').match(/^(\d{4})-(\d{2})$/);
    if (!m) return '';
    var d = new Date(Date.UTC(parseInt(m[1], 10), parseInt(m[2], 10) - 1 + delta, 1));
    var y = d.getUTCFullYear();
    var mo = d.getUTCMonth() + 1;
    return y + '-' + (mo < 10 ? '0' + mo : String(mo));
  }

  function showHomeScreenGuideModal() {
    var ios = isIOSDevice();
    var body = ios
      ? 'iPhone 加入主畫面步驟：\n1. 用 Safari 打開打卡網址。\n2. 點下方「分享」圖示（方框加向上箭頭）。\n3. 點「加入主畫面」→ 右上角「新增」。\n\n提醒：主畫面 App 與 Safari 是分開的環境，改用主畫面 App 第一次掃描會送出「更換手機」申請，核准後就能直接用 App 打卡。'
      : 'Android 加入主畫面步驟：\n1. 用 Chrome 打開打卡網址。\n2. 點右上角「⋮」選單。\n3. 點「加到主畫面」或「安裝應用程式」。\n\n提醒：主畫面 App 與瀏覽器若各自申請綁定，系統會視為「更換手機」，由管理者核准後生效。';
    showModal('改用主畫面 App（選用）', body, [{ label: '知道了', style: 'pri' }]);
  }

  function fillP8LoadingContent(targetEl, ym, onBack) {
    var prevScreen = elScreen;
    elScreen = targetEl;
    try {
      elScreen.textContent = '';
      elScreen.appendChild(
        el('div', { className: 'p8-top' }, [
          el('button', { className: 'back-link', type: 'button', text: '‹ 返回', onClick: onBack })
        ])
      );
      appendBrand(true);
      elScreen.appendChild(el('div', { className: 'spinner' }));
      elScreen.appendChild(el('p', { className: 'who', text: '載入打卡卡片中' + (ym ? '（' + ym + '）' : '') + '…' }));
      appendCopyright();
    } finally {
      elScreen = prevScreen;
    }
  }

  function showP8StatusOverlay(ym, onBack) {
    if (isManualMode() || !document.body) return;
    hideP8StatusOverlay(false);

    var bgTarget =
      elScreen && elScreen.parentNode && elScreen.parentNode !== document.body
        ? elScreen.parentNode
        : elScreen;
    var savedScrollY =
      typeof window.scrollY === 'number'
        ? window.scrollY
        : document.documentElement && typeof document.documentElement.scrollTop === 'number'
          ? document.documentElement.scrollTop
          : 0;
    var savedBgAriaHidden = null;
    var savedBgInert = false;
    var savedTabIndexes = [];

    if (bgTarget) {
      savedBgAriaHidden = typeof bgTarget.getAttribute === 'function' ? bgTarget.getAttribute('aria-hidden') : null;
      savedBgInert = !!bgTarget.inert;
      bgTarget.inert = true;
      if (typeof bgTarget.setAttribute === 'function') {
        bgTarget.setAttribute('inert', '');
        bgTarget.setAttribute('aria-hidden', 'true');
      }
      if (typeof bgTarget.querySelectorAll === 'function') {
        var focusTags = ['button', 'input'];
        for (var ti = 0; ti < focusTags.length; ti++) {
          var nodes = bgTarget.querySelectorAll(focusTags[ti]) || [];
          for (var i = 0; i < nodes.length; i++) {
            var node = nodes[i];
            var prevTi = typeof node.getAttribute === 'function' ? node.getAttribute('tabindex') : null;
            savedTabIndexes.push({ el: node, prev: prevTi });
            if (typeof node.setAttribute === 'function') {
              node.setAttribute('tabindex', '-1');
            }
          }
        }
      }
      if (document.activeElement && typeof document.activeElement.blur === 'function') {
        try {
          document.activeElement.blur();
        } catch (_) {}
      }
    }

    var overlay = el('div', {
      id: 'p8-loading-overlay',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': '載入打卡卡片中',
      tabindex: '-1',
      style: 'position:fixed;inset:0;z-index:900;background:#FAF7ED;color:var(--ink);overflow-y:auto'
    });
    var shell = el('div', { className: 'app-shell' });
    var scr = el('div', { className: 'screen left' });
    fillP8LoadingContent(scr, ym, onBack);
    shell.appendChild(scr);
    overlay.appendChild(shell);
    document.body.appendChild(overlay);
    if (typeof overlay.focus === 'function') {
      try {
        overlay.focus();
      } catch (_) {}
    }

    state.p8Overlay = {
      el: overlay,
      bgTarget: bgTarget,
      savedScrollY: savedScrollY,
      savedBgAriaHidden: savedBgAriaHidden,
      savedBgInert: savedBgInert,
      savedTabIndexes: savedTabIndexes
    };
  }

  function hideP8StatusOverlay(restoreScroll) {
    var ov = state.p8Overlay;
    if (!ov) return;
    state.p8Overlay = null;
    if (ov.el && ov.el.parentNode) {
      ov.el.parentNode.removeChild(ov.el);
    }
    if (ov.bgTarget) {
      ov.bgTarget.inert = ov.savedBgInert;
      if (!ov.savedBgInert && typeof ov.bgTarget.removeAttribute === 'function') {
        ov.bgTarget.removeAttribute('inert');
      }
      if (ov.savedBgAriaHidden === null) {
        if (typeof ov.bgTarget.removeAttribute === 'function') {
          ov.bgTarget.removeAttribute('aria-hidden');
        }
      } else if (typeof ov.bgTarget.setAttribute === 'function') {
        ov.bgTarget.setAttribute('aria-hidden', ov.savedBgAriaHidden);
      }
      for (var i = 0; i < ov.savedTabIndexes.length; i++) {
        var rec = ov.savedTabIndexes[i];
        if (rec.prev === null) {
          if (typeof rec.el.removeAttribute === 'function') {
            rec.el.removeAttribute('tabindex');
          }
        } else if (typeof rec.el.setAttribute === 'function') {
          rec.el.setAttribute('tabindex', rec.prev);
        }
      }
    }
    if (restoreScroll) {
      if (typeof window.scrollTo === 'function') {
        try {
          window.scrollTo(0, ov.savedScrollY);
        } catch (_) {}
      } else if (document.documentElement && typeof document.documentElement.scrollTop === 'number') {
        document.documentElement.scrollTop = ov.savedScrollY;
      }
    }
  }

  function cancelActiveP8() {
    state.p8Seq = (state.p8Seq || 0) + 1;
    state.p8Active = false;
    hideP8StatusOverlay(false);
  }

  function reloadMyCardAfterBackfill(ym) {
    state.p8Active = false;
    state.p8CardInFlight = null;
    openMyCard(ym);
  }

  async function openMyCard(targetMonth) {
    if (typeof isManualMode === 'function' && isManualMode()) return;
    if (state.p8Active) return;
    if (typeof cancelActiveP1 === 'function') cancelActiveP1();
    state.p8Active = true;
    var mySeq = (state.p8Seq || 0) + 1;
    state.p8Seq = mySeq;
    var usedOverlay = false;
    var stoppedP1Camera = false;
    var startedFromP1 = state.currentScreen === 'P1';

    try {
      var token = await getStoredToken();
      if (mySeq !== state.p8Seq) return;
      if (!token) {
        state.p8Active = false;
        showModal('尚未綁定手機', '這支手機還沒綁定，請先掃描現場 QR Code 申請綁定。', [{ label: '知道了', style: 'pri' }]);
        return;
      }

      // 確認目前連線的 API 是否已開放 myCard 能力（正式 API 未升級前維持「第 6 階段開放」提示）
      var st = state.statusData;
      if (!st) {
        if (startedFromP1 && typeof stopCamera === 'function') {
          stopCamera();
          stoppedP1Camera = true;
        }
        if (typeof showP8StatusOverlay === 'function') {
          usedOverlay = true;
          showP8StatusOverlay(targetMonth || '', function () {
            if (mySeq !== state.p8Seq) return;
            state.p8Seq = (state.p8Seq || 0) + 1;
            state.p8Active = false;
            hideP8StatusOverlay(true);
            if (stoppedP1Camera && typeof renderP1Screen === 'function') {
              renderP1Screen();
            }
          });
        }

        var envKey = typeof getActiveEnvName === 'function' ? getActiveEnvName() : 'prod';
        var stEntry = state.p8StatusInFlight;
        if (!stEntry || stEntry.token !== token || stEntry.env !== envKey) {
          var stPromise = Promise.resolve().then(function () {
            return callApi({ action: 'status', token: token });
          });
          stEntry = { token: token, env: envKey, promise: stPromise };
          state.p8StatusInFlight = stEntry;
          var clearStEntry = function () {
            if (state.p8StatusInFlight === stEntry) state.p8StatusInFlight = null;
          };
          stPromise.then(clearStEntry, clearStEntry);
        }

        var stRes = await stEntry.promise;
        if (mySeq !== state.p8Seq) return;

        if (stRes && stRes.ok) {
          st = stRes;
          state.statusData = stRes;
        } else {
          state.p8Active = false;
          if (usedOverlay && typeof hideP8StatusOverlay === 'function') {
            hideP8StatusOverlay(true);
            usedOverlay = false;
          }
          if (stoppedP1Camera && typeof renderP1Screen === 'function') {
            stoppedP1Camera = false;
            renderP1Screen();
          }
          showModal('無法載入', (stRes && stRes.message) || '網路連線異常，請稍後再試。', [{ label: '知道了', style: 'pri' }]);
          return;
        }
      }

      if (!st.capabilities || !st.capabilities.myCard) {
        state.p8Active = false;
        if (usedOverlay && typeof hideP8StatusOverlay === 'function') {
          hideP8StatusOverlay(true);
          usedOverlay = false;
        }
        if (stoppedP1Camera && typeof renderP1Screen === 'function') {
          stoppedP1Camera = false;
          renderP1Screen();
        }
        showMyCardPlaceholder();
        return;
      }

      if (st.deviceStatus === '待核准') {
        state.p8Active = false;
        if (usedOverlay && typeof hideP8StatusOverlay === 'function') {
          hideP8StatusOverlay(true);
          usedOverlay = false;
        }
        if (stoppedP1Camera && typeof renderP1Screen === 'function') {
          stoppedP1Camera = false;
          renderP1Screen();
        }
        showModal('尚未核准', '手機核准後才能查看打卡卡片。', [{ label: '知道了', style: 'pri' }]);
        return;
      }
      if (!st.bound) {
        state.p8Active = false;
        if (usedOverlay && typeof hideP8StatusOverlay === 'function') {
          hideP8StatusOverlay(true);
          usedOverlay = false;
        }
        if (stoppedP1Camera && typeof renderP1Screen === 'function') {
          stoppedP1Camera = false;
          renderP1Screen();
        }
        showModal('尚未綁定手機', '這支手機目前無法查看打卡卡片，請重新掃描現場 QR Code。', [{ label: '知道了', style: 'pri' }]);
        return;
      }

      stoppedP1Camera = false;
      renderP8Loading(targetMonth || '');
      if (usedOverlay && typeof hideP8StatusOverlay === 'function') {
        hideP8StatusOverlay(false);
        usedOverlay = false;
      }

      var cardEnvKey = typeof getActiveEnvName === 'function' ? getActiveEnvName() : 'prod';
      var monthKey = targetMonth || '';
      var cardEntry = state.p8CardInFlight;
      if (!cardEntry || cardEntry.token !== token || cardEntry.month !== monthKey || cardEntry.env !== cardEnvKey) {
        var payload = { action: 'myCard', token: token };
        if (targetMonth) payload.month = targetMonth;
        var cardPromise = Promise.resolve().then(function () {
          return callApi(payload);
        });
        cardEntry = { token: token, month: monthKey, env: cardEnvKey, promise: cardPromise };
        state.p8CardInFlight = cardEntry;
        var clearCardEntry = function () {
          if (state.p8CardInFlight === cardEntry) state.p8CardInFlight = null;
        };
        cardPromise.then(clearCardEntry, clearCardEntry);
      }

      var res = await cardEntry.promise;
      if (mySeq !== state.p8Seq) return;

      if (!res || !res.ok) {
        state.p8Active = false;
        var code = (res && res.code) || 'SERVER_ERROR';
        if (code === 'NOT_APPROVED') {
          showModal('尚未核准', '手機核准後才能查看打卡卡片。', [{ label: '知道了', style: 'pri', onClick: enterP1 }]);
          return;
        }
        if (code === 'DEVICE_DISABLED') {
          renderP3({ code: 'DEVICE_DISABLED' });
          return;
        }
        showModal('無法載入打卡卡片', (res && res.message) || '請稍後再試。', [{ label: '返回', style: 'pri', onClick: enterP1 }]);
        return;
      }

      state.p8Active = false;
      renderP8(res.card);
    } catch (_) {
      if (mySeq !== state.p8Seq) return;
      state.p8Active = false;
      if (usedOverlay && typeof hideP8StatusOverlay === 'function') {
        hideP8StatusOverlay(true);
        usedOverlay = false;
      }
      if (stoppedP1Camera && typeof renderP1Screen === 'function') {
        stoppedP1Camera = false;
        renderP1Screen();
      }
      showModal('無法載入', '無法載入，請稍後再試。', [{ label: '知道了', style: 'pri' }]);
    }
  }

  function renderP8Loading(ym) {
    clearTimersAndCamera(true);
    state.currentScreen = 'P8_LOADING';
    setTheme('');
    elScreen.classList.add('left');
    fillP8LoadingContent(elScreen, ym, enterP1);
  }

  function generateBackfillRequestKey() {
    return 'rk-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
  }

  function formatShortMD(dateStr) {
    var m = String(dateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return String(dateStr || '');
    return parseInt(m[2], 10) + '/' + parseInt(m[3], 10);
  }

  function formatShortSubmitDT(dtStr) {
    var m = String(dtStr || '').match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
    if (!m) return String(dtStr || '');
    return parseInt(m[2], 10) + '/' + parseInt(m[3], 10) + ' ' + m[4] + ':' + m[5];
  }

  function buildBackfillRemindEl(hint, month) {
    var text = '';
    if (hint === 'apply') {
      text = '你有漏打的卡，請到下方「我的打卡卡片」申請補登';
    } else if (hint === 'overdue') {
      text = '你有逾期未補的卡，請到總務處登記';
    } else {
      return null;
    }
    return el(
      'button',
      {
        className: 'bf-remind',
        type: 'button',
        onClick: function () {
          openMyCard(month || undefined);
        }
      },
      [el('i', { text: '!' }), el('span', { text: text })]
    );
  }

  function showP8Toast(msg) {
    state.p8ToastMsg = msg;
    if (state.p8ToastTimer) {
      window.clearTimeout(state.p8ToastTimer);
      state.p8ToastTimer = null;
    }
    state.p8ToastTimer = window.setTimeout(function () {
      state.p8ToastMsg = '';
      var t = document.getElementById('p8-toast-el');
      if (t && t.parentNode) t.parentNode.removeChild(t);
    }, 3500);
  }

  function openBackfillApplyModal(card, dayObj, kind, opts) {
    if (isManualMode()) return;
    opts = opts || {};
    var existing = document.getElementById('bf-modal-backdrop');
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

    var requestKey = generateBackfillRequestKey();
    var reasonOpts = ['忘記打卡', '手機沒電或沒帶', '手機或網路問題', '其他'];
    var selectedReason =
      opts.defaultReason && reasonOpts.indexOf(opts.defaultReason) !== -1 ? opts.defaultReason : '';

    var backdrop = el('div', { id: 'bf-modal-backdrop', className: 'bf-backdrop' });
    var modal = el('div', { className: 'bf-modal', role: 'dialog', 'aria-modal': 'true' });

    modal.appendChild(
      el('h3', {
        text: '申請補登　' + formatShortMD(dayObj.date) + '（' + (dayObj.weekday || '') + '）' + kind
      })
    );
    modal.appendChild(el('div', { className: 'bf-lab', text: '實際時間' }));
    var timeInput = el('input', {
      className: 'bf-time-input',
      type: 'time',
      value: ''
    });
    modal.appendChild(timeInput);
    if (opts.timeSubHint) {
      modal.appendChild(el('div', { className: 'bf-time-sub', text: opts.timeSubHint }));
    }

    modal.appendChild(el('div', { className: 'bf-lab', text: '原因' }));
    var optButtons = [];
    var otherInput = el('input', {
      className: 'bf-other-input',
      type: 'text',
      maxlength: '50',
      placeholder: '請簡述原因（最多 50 字）',
      style: selectedReason === '其他' ? 'display:block' : 'display:none'
    });

    reasonOpts.forEach(function (label) {
      var optBtn = el(
        'button',
        {
          className: selectedReason === label ? 'bf-opt on' : 'bf-opt',
          type: 'button',
          onClick: function () {
            selectedReason = label;
            optButtons.forEach(function (b) {
              b.className = b._label === label ? 'bf-opt on' : 'bf-opt';
            });
            otherInput.style.display = label === '其他' ? 'block' : 'none';
            errEl.textContent = '';
          }
        },
        [el('i'), document.createTextNode(label)]
      );
      optBtn._label = label;
      optButtons.push(optBtn);
      modal.appendChild(optBtn);
    });
    modal.appendChild(otherInput);

    var errEl = el('div', { className: 'bf-err' });
    modal.appendChild(errEl);
    modal.appendChild(el('div', { className: 'bf-hint', text: '送出後由總務處核准' }));

    function closeSelf() {
      if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    }

    var cancelBtn = el('button', {
      className: 'bf-btn sec',
      type: 'button',
      text: '取消',
      onClick: function () {
        closeSelf();
        if (typeof opts.onCancel === 'function') {
          opts.onCancel();
        }
      }
    });
    var submitBtn = el('button', {
      className: 'bf-btn pri',
      type: 'button',
      text: '送出申請',
      onClick: async function () {
        errEl.textContent = '';
        var timeVal = String(timeInput.value || '').trim();
        if (!/^\d{2}:\d{2}$/.test(timeVal)) {
          errEl.textContent = '請填寫實際時間';
          return;
        }
        if (!selectedReason) {
          errEl.textContent = '請選擇原因';
          return;
        }
        var otherVal = selectedReason === '其他' ? String(otherInput.value || '').trim() : '';
        if (selectedReason === '其他') {
          if (!otherVal) {
            errEl.textContent = '請填寫原因說明';
            return;
          }
          if (otherVal.length > 50) {
            errEl.textContent = '原因說明不可超過 50 字';
            return;
          }
        }
        // 前端時間合理性檢查（§6.8）
        var otherSideDisplay = kind === '上班' ? dayObj.outDisplay : dayObj.inDisplay;
        var otherTimeMatch = String(otherSideDisplay || '').match(/(\d{2}:\d{2})/);
        if (otherTimeMatch) {
          if (kind === '上班' && timeVal >= otherTimeMatch[1]) {
            errEl.textContent = '時間要早於當天的下班時間';
            return;
          }
          if (kind === '下班' && timeVal <= otherTimeMatch[1]) {
            errEl.textContent = '時間要晚於當天的上班時間';
            return;
          }
        }
        var nowDt = new Date();
        var todayLocal =
          nowDt.getFullYear() +
          '-' +
          (nowDt.getMonth() + 1 < 10 ? '0' + (nowDt.getMonth() + 1) : nowDt.getMonth() + 1) +
          '-' +
          (nowDt.getDate() < 10 ? '0' + nowDt.getDate() : nowDt.getDate());
        if (dayObj.date === todayLocal) {
          var nowHM =
            (nowDt.getHours() < 10 ? '0' + nowDt.getHours() : nowDt.getHours()) +
            ':' +
            (nowDt.getMinutes() < 10 ? '0' + nowDt.getMinutes() : nowDt.getMinutes());
          if (timeVal > nowHM) {
            errEl.textContent = '不能填寫未來的時間';
            return;
          }
        }

        submitBtn.disabled = true;
        submitBtn.textContent = '送出中…';
        var token = await getStoredToken();
        var res = await callApi({
          action: 'requestBackfill',
          token: token,
          date: dayObj.date,
          kind: kind === '上班' ? 'in' : 'out',
          time: timeVal,
          reasonType: selectedReason,
          reasonText: otherVal,
          requestKey: requestKey
        });
        if (!res || !res.ok) {
          submitBtn.disabled = false;
          submitBtn.textContent = '送出申請';
          if (!res || res.code === 'NETWORK' || res.code === 'UNKNOWN') {
            errEl.textContent = '沒有連上網路，請稍後再送一次';
          } else {
            errEl.textContent = res.message || '送出失敗，請稍後再試';
          }
          return;
        }
        closeSelf();
        if (typeof opts.onSuccess === 'function') {
          opts.onSuccess(timeVal, res);
        } else {
          showP8Toast('已送出，等總務處核准');
          reloadMyCardAfterBackfill(card.yearMonth);
        }
      }
    });

    modal.appendChild(el('div', { className: 'bf-btns' }, [cancelBtn, submitBtn]));
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);
  }

  // ===== 畫面：送出今日上班補登完成提示（SPEC v1.65 §6.11 截圖-3） =====
  function renderBackfillSubmitted(info) {
    clearTimersAndCamera();
    state.currentScreen = 'BACKFILL_DONE';
    setTheme('ok');
    vibrate(80);
    elScreen.textContent = '';
    appendBrand();

    elScreen.appendChild(el('div', { className: 'status-icon ok', text: '✓' }));
    elScreen.appendChild(el('div', { className: 'title-lg', text: '已送出今日上班補登申請' }));
    elScreen.appendChild(
      el('div', null, [
        el('span', { className: 'pill warn', text: '待總務處核准' })
      ])
    );
    elScreen.appendChild(el('div', { className: 'big-time', text: info.time || '--:--' }));

    var metaParts = [];
    if (info.staffName) metaParts.push(info.staffName);
    metaParts.push(formatShortMD(info.date) + '（' + (info.weekday || '') + '）上班');
    elScreen.appendChild(
      el('div', {
        style: 'font-size:15px;margin-top:4px;opacity:0.9',
        text: metaParts.join(' · ')
      })
    );

    elScreen.appendChild(
      el('div', { className: 'ok-note-card' }, [
        el('ul', null, [
          el('li', { text: '等總務處核准即可，今天沒有記遲到。' }),
          el('li', { text: '下班時照常掃 QR 打下班卡。' })
        ])
      ])
    );

    elScreen.appendChild(el('div', { className: 'spacer' }));

    // v1.65：用手機相機掃 QR 為「我的打卡卡片」＋「再掃一次」；在 App 裡掃為「我的打卡卡片」＋「完成」（不自動 3 秒返回）
    var rightLabel = info.entryMode === 'app' ? '完成' : '再掃一次';
    elScreen.appendChild(
      el('div', { className: 'btn-row' }, [
        el('button', {
          className: 'btn sec-ok',
          type: 'button',
          text: '我的打卡卡片',
          onClick: function () { openMyCard(); }
        }),
        el('button', {
          className: 'btn pri',
          type: 'button',
          text: rightLabel,
          onClick: function () {
            state.entryMode = 'app';
            enterP1();
          }
        })
      ])
    );
    appendCopyright();
  }

  // ===== 畫面：這次沒有打卡（靜態頁，不開相機；SPEC v1.65） =====
  function renderPunchSkipped() {
    clearTimersAndCamera();
    state.currentScreen = 'PUNCH_SKIPPED';
    setTheme('');
    elScreen.textContent = '';
    appendBrand();

    elScreen.appendChild(el('div', { className: 'status-icon skip', text: '✓' }));
    elScreen.appendChild(el('div', { className: 'title-lg', text: '這次沒有打卡' }));
    elScreen.appendChild(
      el('div', {
        className: 'sub',
        style: 'margin-top:8px',
        text: '不會留下任何打卡紀錄，可以直接關閉網頁。'
      })
    );
    elScreen.appendChild(el('div', { className: 'spacer' }));
    elScreen.appendChild(
      el('div', { className: 'btn-row' }, [
        el('button', {
          className: 'btn sec',
          type: 'button',
          text: '我的打卡卡片',
          onClick: function () { openMyCard(); }
        }),
        el('button', {
          className: 'btn pri',
          type: 'button',
          text: '再掃一次',
          onClick: function () {
            state.entryMode = 'app';
            enterP1();
          }
        })
      ])
    );
    appendCopyright();
  }

  function openBackfillPendingModal(card, dayObj, kind, req) {
    if (isManualMode()) return;
    var existing = document.getElementById('bf-modal-backdrop');
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

    var backdrop = el('div', { id: 'bf-modal-backdrop', className: 'bf-backdrop' });
    var modal = el('div', { className: 'bf-modal', role: 'dialog', 'aria-modal': 'true' });

    modal.appendChild(
      el('h3', {
        text: '補登申請　' + formatShortMD(dayObj.date) + '（' + (dayObj.weekday || '') + '）' + kind
      })
    );
    var reasonDisplay = req.reasonType === '其他' ? '其他：' + (req.reasonText || '') : req.reasonType || '';
    var dl = el('dl', { className: 'bf-dl' }, [
      el('dt', { text: '狀態' }),
      el('dd', null, [el('span', { className: 'bf-state', text: '待總務處核准' })]),
      el('dt', { text: '實際時間' }),
      el('dd', { className: 'mono', text: req.time || '' }),
      el('dt', { text: '原因' }),
      el('dd', { text: reasonDisplay }),
      el('dt', { text: '送出' }),
      el('dd', { text: formatShortSubmitDT(req.submittedAt) })
    ]);
    modal.appendChild(dl);

    var errEl = el('div', { className: 'bf-err' });
    modal.appendChild(errEl);

    function closeSelf() {
      if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
    }

    var confirming = false;
    var closeBtn = el('button', { className: 'bf-btn sec', type: 'button', text: '關閉', onClick: closeSelf });
    var withdrawBtn = el('button', {
      className: 'bf-btn warn',
      type: 'button',
      text: '撤回申請',
      onClick: async function () {
        if (!confirming) {
          confirming = true;
          errEl.textContent = '確定撤回這筆申請？再按一次確認撤回。';
          withdrawBtn.textContent = '確定撤回';
          return;
        }
        withdrawBtn.disabled = true;
        withdrawBtn.textContent = '撤回中…';
        var token = await getStoredToken();
        var res = await callApi({
          action: 'withdrawBackfill',
          token: token,
          requestId: req.id
        });
        if (!res || !res.ok) {
          withdrawBtn.disabled = false;
          withdrawBtn.textContent = '撤回申請';
          confirming = false;
          errEl.textContent = (res && res.message) || '撤回失敗，請稍後再試';
          return;
        }
        closeSelf();
        showP8Toast('已撤回補登申請');
        reloadMyCardAfterBackfill(card.yearMonth);
      }
    });

    modal.appendChild(el('div', { className: 'bf-btns' }, [closeBtn, withdrawBtn]));
    backdrop.appendChild(modal);
    document.body.appendChild(backdrop);
  }

  function renderP8(card) {
    clearTimersAndCamera();
    state.currentScreen = 'P8';
    setTheme('');
    elScreen.classList.add('left');
    elScreen.textContent = '';
    appendBrand();

    var canPrev = card.yearMonth > card.minMonth;
    var canNext = card.yearMonth < card.maxMonth;

    if (state.p8ToastMsg) {
      elScreen.appendChild(el('div', { id: 'p8-toast-el', className: 'p8-toast', text: state.p8ToastMsg }));
    }

    var topBar = el('div', { className: 'p8-top' }, [
      el('button', { className: 'back-link', type: 'button', text: '‹ 返回', onClick: enterP1 }),
      el('div', { className: 'p8-month-nav' }, [
        el('button', {
          className: 'p8-month-btn',
          type: 'button',
          text: '‹ 上月',
          disabled: !canPrev,
          onClick: function () {
            if (canPrev) openMyCard(shiftMonthStr(card.yearMonth, -1));
          }
        }),
        el('span', { className: 'p8-month-label mono', text: card.year + '/' + (card.month < 10 ? '0' + card.month : card.month) }),
        el('button', {
          className: 'p8-month-btn',
          type: 'button',
          text: '下月 ›',
          disabled: !canNext,
          onClick: function () {
            if (canNext) openMyCard(shiftMonthStr(card.yearMonth, 1));
          }
        })
      ])
    ]);
    elScreen.appendChild(topBar);

    var table = el('table');
    var thead = el('thead', {}, [
      el('tr', {}, [
        el('th', { style: 'width:19%', text: '日' }),
        el('th', { style: 'width:9%', text: '班' }),
        el('th', { style: 'width:24%', text: '上班' }),
        el('th', { style: 'width:24%', text: '下班' }),
        el('th', { style: 'width:24%', text: '註' })
      ])
    ]);
    table.appendChild(thead);

    var tbody = el('tbody');
    if (card.omittedTopNote) {
      tbody.appendChild(
        el('tr', {}, [
          el('td', {
            colspan: '5',
            style: 'color:#6B5D3A;font-family:var(--sans)',
            text: card.omittedTopNote
          })
        ])
      );
    }
    (card.days || []).forEach(function (d) {
      var inSlot = d.inSlot || {};
      var outSlot = d.outSlot || {};
      var hasTap = !!(inSlot.canApply || inSlot.pendingRequest || outSlot.canApply || outSlot.pendingRequest);
      var trCls = [d.rowStyle || '', hasTap ? 'tap' : ''].filter(Boolean).join(' ');
      var tr = el('tr', { className: trCls });
      tr.appendChild(el('td', { text: d.dayPadded + ' ' + d.weekday }));
      tr.appendChild(el('td', { text: d.shiftCode || '' }));

      // 上班格
      var tdIn = el('td', { className: !inSlot.canApply && !inSlot.pendingRequest && d.inRed ? 'r' : '' });
      if (inSlot.pendingRequest) {
        tdIn.appendChild(
          el('button', {
            className: 'bf-pend-btn',
            type: 'button',
            text: '待 ' + (inSlot.pendingRequest.time || ''),
            onClick: function () {
              openBackfillPendingModal(card, d, '上班', inSlot.pendingRequest);
            }
          })
        );
      } else if (inSlot.canApply) {
        tdIn.appendChild(
          el('button', {
            className: 'bf-add-btn',
            type: 'button',
            text: '＋補登',
            onClick: function () {
              openBackfillApplyModal(card, d, '上班');
            }
          })
        );
      } else {
        tdIn.appendChild(document.createTextNode(d.inDisplay || ''));
        if (d.pendingPunches && d.pendingPunches.length > 0) {
          tdIn.appendChild(el('span', { className: 'mini-pend', text: '待 ' + d.pendingPunches[0].time }));
        }
      }
      tr.appendChild(tdIn);

      // 下班格
      var tdOut = el('td', { className: !outSlot.canApply && !outSlot.pendingRequest && d.outRed ? 'r' : '' });
      if (outSlot.pendingRequest) {
        tdOut.appendChild(
          el('button', {
            className: 'bf-pend-btn',
            type: 'button',
            text: '待 ' + (outSlot.pendingRequest.time || ''),
            onClick: function () {
              openBackfillPendingModal(card, d, '下班', outSlot.pendingRequest);
            }
          })
        );
      } else if (outSlot.canApply) {
        tdOut.appendChild(
          el('button', {
            className: 'bf-add-btn',
            type: 'button',
            text: '＋補登',
            onClick: function () {
              openBackfillApplyModal(card, d, '下班');
            }
          })
        );
      } else {
        tdOut.appendChild(document.createTextNode(d.outDisplay || ''));
      }
      tr.appendChild(tdOut);

      tr.appendChild(el('td', { className: 'note-col' + (d.noteRed ? ' r' : ''), text: d.note || '' }));
      tbody.appendChild(tr);
    });
    if (card.omittedNote) {
      tbody.appendChild(
        el('tr', {}, [
          el('td', {
            colspan: '5',
            style: 'color:#6B5D3A;font-family:var(--sans)',
            text: card.omittedNote
          })
        ])
      );
    }
    table.appendChild(tbody);

    var cardBox = el('div', { className: 'mini-card' }, [
      el('div', { className: 'mini-card-head' }, [
        el('span', { className: 'mini-card-title', text: '出勤卡' }),
        el('span', { className: 'mini-card-meta', text: card.staffName + '　' + card.year + '/' + (card.month < 10 ? '0' + card.month : card.month) })
      ]),
      table
    ]);
    elScreen.appendChild(cardBox);

    if (card.rejectedRequests && card.rejectedRequests.length > 0) {
      card.rejectedRequests.forEach(function (rj) {
        var box = el('div', { className: 'p8-reject-box' }, [
          el('b', {
            text: '✕ 未核准：' + (rj.dateShort || formatShortMD(rj.date)) + '（' + (rj.weekday || '') + '）' + (rj.kind || '')
          }),
          document.createTextNode('理由：' + (rj.rejectReason || ''))
        ]);
        elScreen.appendChild(box);
      });
    }

    elScreen.appendChild(
      el('div', {
        className: 'p8-how',
        text: '紅框「＋補登」可點選申請，缺卡後 3 天內（不含假日）'
      })
    );

    if (!card.compact) {
      var st = card.stats || {};
      var summaryText =
        '本月：應出勤 ' + (st.expectedDays || 0) + ' 天、已出勤 ' + (st.attendedDays || 0) +
        ' 天、遲到 ' + (st.lateCount || 0) + ' 次、早退 ' + (st.earlyCount || 0) +
        ' 次、缺卡 ' + (st.missingCount || 0) + ' 次。有疑問請直接找總務處補登。';
      elScreen.appendChild(el('div', { className: 'p8-summary', text: summaryText }));

      if (st.leaveDays > 0 && Array.isArray(st.leaveBreakdown) && st.leaveBreakdown.length > 0) {
        var leaveParts = [];
        st.leaveBreakdown.forEach(function (it) {
          leaveParts.push(it.type + ' ' + it.days);
        });
        elScreen.appendChild(
          el('div', {
            className: 'p8-leave-total',
            text: '請假 ' + st.leaveDays + ' 天：' + leaveParts.join('｜')
          })
        );
      }

      if (card.makeupFootnotes && card.makeupFootnotes.length > 0) {
        var fnBox = el('div', { className: 'p8-footnotes' });
        card.makeupFootnotes.forEach(function (fn) {
          fnBox.appendChild(el('div', { text: '* 補登：' + fn }));
        });
        elScreen.appendChild(fnBox);
      }

      elScreen.appendChild(
        el('div', { className: 'p8-install-wrap' }, [
          el('button', {
            className: 'p8-install-link',
            type: 'button',
            text: '改用主畫面 App（選用）',
            onClick: showHomeScreenGuideModal
          })
        ])
      );
    }
    appendCopyright();
  }

  // ===== API 呼叫（絕不快取、不印出請求內容；v1.44 加 25 秒逾時與 NETWORK/UNKNOWN 分流） =====
  async function callApi(payload) {
    if (typeof window.__PUNCH_MOCK_API__ === 'function') {
      return await window.__PUNCH_MOCK_API__(payload);
    }
    if (isManualMode()) {
      return { ok: false, code: 'MANUAL_MODE', message: '手冊模式不呼叫 API' };
    }
    if (typeof navigator.onLine === 'boolean' && !navigator.onLine) {
      return { ok: false, code: 'NETWORK', message: '沒有網路，打卡沒有送出' };
    }
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timeoutId = null;
    if (controller) {
      timeoutId = window.setTimeout(function () {
        try {
          controller.abort();
        } catch (_) {}
      }, API_TIMEOUT_MS);
    }
    try {
      var fetchOpts = {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
        redirect: 'follow'
      };
      if (controller) {
        fetchOpts.signal = controller.signal;
      }
      var res = await fetch(getActiveApiUrl(), fetchOpts);
      if (!res || !res.ok || (typeof res.status === 'number' && res.status !== 200)) {
        return { ok: false, code: 'UNKNOWN', message: '不確定有沒有打上' };
      }
      var text = await res.text();
      return JSON.parse(text);
    } catch (_) {
      return { ok: false, code: 'UNKNOWN', message: '不確定有沒有打上' };
    } finally {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    }
  }

  // ===== 定位（v1.29：watchPosition 最多 15 秒多次取樣，誤差 <= 150m 立刻送出，絕不保存或顯示經緯度） =====
  function getLocationSampled() {
    if (isManualMode()) {
      return Promise.resolve({ ok: false, code: 'MANUAL_MODE' });
    }
    if (typeof state.cancelActiveGeo === 'function') {
      var prevCancel = state.cancelActiveGeo;
      state.cancelActiveGeo = null;
      prevCancel();
    } else {
      stopLocationWatch();
    }
    return new Promise(function (resolve) {
      if (
        !('geolocation' in navigator) ||
        typeof navigator.geolocation.watchPosition !== 'function'
      ) {
        resolve({ ok: false, code: 'NO_LOCATION_PERMISSION' });
        return;
      }

      var settled = false;
      var bestPos = null;

      function finish(result) {
        if (settled) return;
        settled = true;
        state.cancelActiveGeo = null;
        stopLocationWatch();
        bestPos = null;
        resolve(result);
      }

      state.cancelActiveGeo = function () {
        finish({ ok: false, code: 'CANCELLED' });
      };

      state.geoSampleTimer = window.setTimeout(function () {
        if (bestPos) {
          finish({
            ok: true,
            lat: bestPos.lat,
            lng: bestPos.lng,
            accuracy: bestPos.accuracy
          });
        } else {
          finish({ ok: false, code: 'LOCATION_TIMEOUT' });
        }
      }, LOCATION_SAMPLE_TIMEOUT_MS);

      try {
        state.geoWatchId = navigator.geolocation.watchPosition(
          function (pos) {
            if (settled) return;
            if (
              !pos ||
              !pos.coords ||
              typeof pos.coords.latitude !== 'number' ||
              typeof pos.coords.longitude !== 'number' ||
              !isFinite(pos.coords.latitude) ||
              !isFinite(pos.coords.longitude)
            ) {
              return;
            }
            var acc =
              typeof pos.coords.accuracy === 'number' && isFinite(pos.coords.accuracy) && pos.coords.accuracy >= 0
                ? pos.coords.accuracy
                : Infinity;
            if (!bestPos || acc < bestPos.accuracy) {
              bestPos = {
                lat: pos.coords.latitude,
                lng: pos.coords.longitude,
                accuracy: acc
              };
            }
            if (acc <= LOCATION_ACCURACY_THRESHOLD_M) {
              finish({
                ok: true,
                lat: bestPos.lat,
                lng: bestPos.lng,
                accuracy: bestPos.accuracy
              });
            }
          },
          function (err) {
            if (settled) return;
            if (err && err.code === 1) {
              stopLocationWatch();
              queryGeoPermissionState().then(function (permState) {
                finish({ ok: false, code: 'NO_LOCATION_PERMISSION', permissionState: permState });
              });
            }
            // code 2（暫時無法定位）與 code 3（單次逾時）不提前失敗，持續等到 15 秒結束再決定送出最佳筆或逾時
          },
          {
            enableHighAccuracy: true,
            timeout: LOCATION_SAMPLE_TIMEOUT_MS,
            maximumAge: 0
          }
        );
      } catch (_) {
        finish({ ok: false, code: 'LOCATION_TIMEOUT' });
      }
    });
  }

  // ===== 解析 QR Code 內容（https://<網站>/s?site=...&v=...&k=...） =====
  function parseQrUrl(rawText) {
    try {
      var u = new URL(String(rawText || '').trim());
      var site = (u.searchParams.get('site') || '').trim();
      var v = (u.searchParams.get('v') || '').trim();
      var k = (u.searchParams.get('k') || '').trim();
      if (site && v && k) {
        return { site: site, v: v, k: k };
      }
    } catch (_) {}
    return null;
  }

  // ===== 相機與 QR 掃描引擎（BarcodeDetector 優先，不支援才延後動態載入本地 jsQR，SPEC v1.44） =====
  function loadJsQrOnce() {
    if (isManualMode()) return Promise.resolve(false);
    if (typeof window.jsQR === 'function') return Promise.resolve(true);
    if (state.jsQrPromise) return state.jsQrPromise;
    state.jsQrPromise = new Promise(function (resolve) {
      var src = document.body.getAttribute('data-entry') === 'url' ? '../jsqr.min.js' : './jsqr.min.js';
      var script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.onload = function () {
        resolve(typeof window.jsQR === 'function');
      };
      script.onerror = function () {
        state.jsQrPromise = null;
        resolve(false);
      };
      (document.head || document.body || document.documentElement).appendChild(script);
    });
    return state.jsQrPromise;
  }

  async function initBarcodeDetector() {
    if (isManualMode()) return false;
    if (state.useNativeDetector && state.barcodeDetector) return true;
    if (!state.detectorChecked) {
      state.detectorChecked = true;
      if ('BarcodeDetector' in window) {
        try {
          var formats = await window.BarcodeDetector.getSupportedFormats();
          if (Array.isArray(formats) && formats.includes('qr_code')) {
            state.barcodeDetector = new window.BarcodeDetector({ formats: ['qr_code'] });
            state.useNativeDetector = true;
            return true;
          }
        } catch (_) {}
      }
      state.barcodeDetector = null;
      state.useNativeDetector = false;
    }
    return await loadJsQrOnce();
  }

  function stopCamera() {
    state.cameraSessionId = (state.cameraSessionId || 0) + 1;
    state.isScanning = false;
    if (state.scanTimer) {
      window.clearTimeout(state.scanTimer);
      state.scanTimer = null;
    }
    if (state.mediaStream) {
      state.mediaStream.getTracks().forEach(function (t) {
        t.stop();
      });
      state.mediaStream = null;
    }
  }

  function decodeFrameWithJsQR(videoEl) {
    if (typeof window.jsQR !== 'function') return null;
    if (!videoEl.videoWidth || !videoEl.videoHeight) return null;
    var maxDim = 640;
    var scale = Math.min(1, maxDim / Math.max(videoEl.videoWidth, videoEl.videoHeight));
    var w = Math.max(1, Math.floor(videoEl.videoWidth * scale));
    var h = Math.max(1, Math.floor(videoEl.videoHeight * scale));
    if (!state.offscreenCanvas) {
      state.offscreenCanvas = document.createElement('canvas');
      state.offscreenCtx = state.offscreenCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (state.offscreenCanvas.width !== w || state.offscreenCanvas.height !== h) {
      state.offscreenCanvas.width = w;
      state.offscreenCanvas.height = h;
    }
    state.offscreenCtx.drawImage(videoEl, 0, 0, w, h);
    var img = state.offscreenCtx.getImageData(0, 0, w, h);
    var code = window.jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' });
    return code ? code.data : null;
  }

  function startCameraInto(videoEl, onDecoded, onError, onReady) {
    if (isManualMode()) return;
    stopCamera();
    var camSession = state.cameraSessionId;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      onError('unsupported');
      return;
    }

    initBarcodeDetector()
      .then(function (ready) {
        if (camSession !== state.cameraSessionId) return null;
        if (!ready) {
          throw { name: 'scanner_unavailable' };
        }
        return navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'environment' },
            width: { ideal: 1280 },
            height: { ideal: 720 }
          },
          audio: false
        });
      })
      .then(function (stream) {
        if (!stream) return null;
        if (camSession !== state.cameraSessionId) {
          if (typeof stream.getTracks === 'function') {
            stream.getTracks().forEach(function (t) {
              t.stop();
            });
          }
          return null;
        }
        state.mediaStream = stream;
        videoEl.srcObject = stream;
        videoEl.setAttribute('playsinline', '');
        videoEl.setAttribute('webkit-playsinline', '');
        videoEl.muted = true;
        return videoEl.play();
      })
      .then(function () {
        if (camSession !== state.cameraSessionId || !state.mediaStream) return;
        if (typeof onReady === 'function') {
          onReady();
        }
        state.isScanning = true;
        var loop = async function () {
          if (!state.isScanning || camSession !== state.cameraSessionId) return;
          try {
            var decoded = null;
            if (videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
              if (state.useNativeDetector && state.barcodeDetector) {
                try {
                  var res = await state.barcodeDetector.detect(videoEl);
                  if (!state.isScanning || camSession !== state.cameraSessionId) return;
                  if (res && res.length > 0 && res[0].rawValue) {
                    decoded = res[0].rawValue;
                  }
                } catch (_) {
                  if (!state.isScanning || camSession !== state.cameraSessionId) return;
                  state.useNativeDetector = false;
                  decoded = decodeFrameWithJsQR(videoEl);
                }
              } else {
                decoded = decodeFrameWithJsQR(videoEl);
              }
            }
            if (decoded) {
              if (!state.isScanning || camSession !== state.cameraSessionId) return;
              stopCamera();
              onDecoded(decoded);
              return;
            }
          } catch (_) {}
          if (!state.isScanning || camSession !== state.cameraSessionId) return;
          state.scanTimer = window.setTimeout(loop, 150);
        };
        loop();
      })
      .catch(function (err) {
        if (camSession !== state.cameraSessionId) return;
        stopCamera();
        onError(err && err.name ? err.name : 'denied');
      });
  }

  // ===== 畫面：載入中 =====
  function renderLoading(message) {
    clearTimersAndCamera();
    state.currentScreen = 'LOADING';
    setTheme('');
    elScreen.textContent = '';
    appendBrand(true);
    elScreen.appendChild(el('div', { className: 'spinner' }));
    elScreen.appendChild(el('div', { className: 'title-md', text: message || '處理中…' }));
    appendCopyright();
  }

  // SPEC v1.44 / v1.47 #125：enterP1 與 handleScannedQr 共用的待確認通行碼接回流程
  async function tryRecoverPendingToken(opts) {
    var o = opts || {};
    var pendingRec = readPendingTokenRecord();
    if (!pendingRec || !pendingRec.token) return null;
    var stPending =
      typeof o.fetchStatus === 'function'
        ? await o.fetchStatus(pendingRec.token)
        : await callApi({ action: 'status', token: pendingRec.token });
    if (stPending && stPending.ok && stPending.bound) {
      await saveStoredToken(pendingRec.token);
      clearPendingToken();
      if (typeof o.shouldWriteStatus !== 'function' || o.shouldWriteStatus()) {
        state.statusData = stPending;
      }
      return { token: pendingRec.token, status: stPending };
    }
    return null;
  }

  function getOrStartP1Status(token) {
    var envKey = getActiveEnvName();
    var apiUrl = getActiveApiUrl();
    var entry = state.p1StatusInFlight;
    if (!entry || entry.token !== token || entry.env !== envKey || entry.apiUrl !== apiUrl) {
      var promise = Promise.resolve().then(function () {
        return callApi({ action: 'status', token: token });
      });
      entry = { token: token, env: envKey, apiUrl: apiUrl, promise: promise };
      state.p1StatusInFlight = entry;
      var clearEntry = function () {
        if (state.p1StatusInFlight === entry) state.p1StatusInFlight = null;
      };
      promise.then(clearEntry, clearEntry);
    }
    return entry.promise;
  }

  // ===== 畫面：P1 掃描（含 P7 紫色更換提醒） =====
  async function enterP1() {
    if (isManualMode()) return;
    renderLoading('正在開啟掃描畫面…');
    syncTestBanner();
    var mySeq = (state.p1Seq || 0) + 1;
    state.p1Seq = mySeq;

    try {
      // 查詢最新狀態（若有通行碼；v1.44/v1.47 無正式通行碼但有待確認通行碼時先以它試著接回）
      var token = await getStoredToken();
      if (mySeq !== state.p1Seq) return;
      if (!token) {
        var recovered = await tryRecoverPendingToken({
          fetchStatus: getOrStartP1Status,
          shouldWriteStatus: function () {
            return mySeq === state.p1Seq;
          }
        });
        if (mySeq !== state.p1Seq) return;
        if (recovered) {
          renderP1Screen();
          return;
        }
      }
      if (token) {
        var st = await getOrStartP1Status(token);
        if (mySeq !== state.p1Seq) return;
        if (st && st.ok) {
          state.statusData = st;
          if (st.deviceStatus === 'DEVICE_DISABLED' && !state.reapplyMode) {
            renderP3({ code: 'DEVICE_DISABLED' });
            return;
          }
        } else if (st && st.code === 'STAFF_INACTIVE') {
          renderP3({ code: 'STAFF_INACTIVE', message: st.message });
          return;
        }
      } else {
        state.statusData = null;
      }
    } catch (_) {
      if (mySeq !== state.p1Seq) return;
    }

    if (mySeq !== state.p1Seq) return;
    renderP1Screen();
  }

  function renderCameraFallbackInto(cameraArea) {
    cameraArea.textContent = '';
    var steps = isIOSDevice()
      ? [
          '打開 iPhone「設定」→「Safari」（或您使用的瀏覽器）→「相機」，選擇「允許」。',
          '或直接改用 iPhone 內建相機掃描牆上 QR Code 並點開網址即可自動打卡。'
        ]
      : [
          '點瀏覽器網址列左側圖示 →「權限」→ 開啟「相機」。',
          '或直接改用手機內建相機掃描牆上 QR Code 並點開網址即可自動打卡。'
        ];
    cameraArea.appendChild(
      el('div', { className: 'camera-fallback' }, [
        el('b', { text: '需要相機權限才能掃描 QR Code' }),
        el(
          'ol',
          null,
          steps.map(function (s) {
            return el('li', { text: s });
          })
        ),
        el('button', {
          className: 'btn bad',
          type: 'button',
          text: '我已開啟，再試一次',
          onClick: renderP1Screen
        })
      ])
    );
  }

  function renderP1Screen() {
    clearTimersAndCamera();
    state.currentScreen = 'P1';
    setTheme('');
    elScreen.textContent = '';
    appendBrand();

    var st = state.statusData;
    var hasSwap = !!(st && st.bound && st.pendingSwap);

    // P7 舊手機收到更換提醒（不可關閉）
    if (hasSwap) {
      elScreen.appendChild(
        el('div', { className: 'swap-banner' }, [
          el('b', { text: '有人申請把你的打卡改到另一支手機' }),
          el('br'),
          document.createTextNode(
            (st.pendingSwap.requestedAtShort || '') +
              ' 申請（' +
              (st.pendingSwap.deviceDesc || '另一支手機') +
              '）。如果不是你，請立刻告訴管理者。'
          )
        ])
      );
    }

    // 頂部：姓名 · 日期 · 今天班別（SPEC v1.51：優先讀平的 staffName，退回 staff.name）
    var headerText = '';
    var stStaffName = st ? st.staffName || (st.staff && st.staff.name) || '' : '';
    if (st && st.bound && stStaffName && st.today) {
      var shiftText = st.today.isWorking && st.today.shift
        ? st.today.shift.name + ' ' + st.today.shift.startTime + '–' + st.today.shift.endTime
        : '今天沒有排班';
      headerText =
        stStaffName +
        '　·　' +
        formatDisplayDate(st.today.date, st.today.weekday) +
        '　·　' +
        shiftText;
    } else if (state.reapplyMode) {
      headerText = formatDisplayDate() + '　·　請掃描牆上 QR Code 重新申請綁定';
    } else {
      headerText = formatDisplayDate() + '　·　尚未綁定手機';
    }
    elScreen.appendChild(el('div', { className: 'who', text: headerText }));

    // 相機觀景窗容器
    var cameraArea = el('div');
    var vf = el('div', { className: 'viewfinder' + (hasSwap ? ' compact' : '') });
    var videoEl = null;
    var camHintEl = null;
    if (isManualMode() && manualOverrides && manualOverrides.viewfinderSlot) {
      vf.appendChild(manualOverrides.viewfinderSlot);
    } else {
      videoEl = el('video', {
        playsinline: '',
        'webkit-playsinline': '',
        muted: '',
        autoplay: ''
      });
      vf.appendChild(videoEl);
    }
    vf.appendChild(el('div', { className: 'viewfinder-frame' }));
    if (!isManualMode()) {
      camHintEl = el('div', { className: 'viewfinder-status', text: '相機啟動中…' });
      vf.appendChild(camHintEl);
    }
    cameraArea.appendChild(vf);
    elScreen.appendChild(cameraArea);

    elScreen.appendChild(el('div', { className: 'title-md', text: '對準牆上的 QR Code' }));
    elScreen.appendChild(
      el('div', {
        className: 'who',
        text: '掃描時會確認你的位置（最多約 15 秒），確認後立即刪除，不會保存。'
      })
    );

    if (hasSwap) {
      elScreen.appendChild(
        el('div', {
          className: 'who',
          text: '這支手機在核准前仍可正常打卡'
        })
      );
    }

    // 底部：我的打卡卡片 + 今天已打的卡（SPEC v1.53 §6.9：待核准手機不顯示其他打卡）
    var isPendingDevice = !!(st && st.bound && st.deviceStatus === '待核准');
    var todaySummary = isPendingDevice ? '這支手機今天還沒有打卡紀錄' : '今天：尚未打卡';
    if (st && st.bound && st.today) {
      if (isPendingDevice) {
        if (st.today.pendingPunches && st.today.pendingPunches.length > 0) {
          todaySummary = '待核准 ' + st.today.pendingPunches[0].time;
        }
      } else {
        var parts = [];
        if (st.today.clockIn) parts.push('上班 ' + st.today.clockIn);
        if (st.today.clockOut) parts.push('下班 ' + st.today.clockOut);
        if (parts.length > 0) {
          todaySummary = parts.join('　');
        } else if (st.today.pendingPunches && st.today.pendingPunches.length > 0) {
          todaySummary = '待核准 ' + st.today.pendingPunches[0].time;
        }
      }
    }

    var p1Remind = st && st.bound ? buildBackfillRemindEl(st.backfillHint, st.backfillMonth) : null;
    if (p1Remind) {
      elScreen.appendChild(p1Remind);
    }

    elScreen.appendChild(
      el('div', { className: 'p1-footer' }, [
        el('button', {
          className: 'link-btn',
          type: 'button',
          text: '📇 我的打卡卡片',
          onClick: function () { openMyCard(); }
        }),
        el('span', { className: 'mono', text: todaySummary })
      ])
    );
    appendCopyright();

    // 啟動相機（手冊模式若指定 cameraDenied 則直接畫權限被拒畫面，不開相機）
    if (isManualMode() && manualOverrides && manualOverrides.cameraDenied) {
      renderCameraFallbackInto(cameraArea);
      return;
    }
    startCameraInto(
      videoEl,
      function (rawText) {
        var parsed = parseQrUrl(rawText);
        if (!parsed) {
          renderP3({ code: 'QR_INVALID' });
          return;
        }
        state.entryMode = 'app';
        handleScannedQr(parsed);
      },
      function () {
        renderCameraFallbackInto(cameraArea);
      },
      function () {
        if (camHintEl && camHintEl.parentNode) {
          camHintEl.parentNode.removeChild(camHintEl);
        }
      }
    );
  }

  // ===== 核心打卡流程（流程一：方式一與方式二共用） =====
  async function handleScannedQr(qr) {
    cancelActiveP8();
    cancelActiveP1();
    state.pendingQr = qr;
    state.pendingQrScannedAt = Date.now();
    var token = await getStoredToken();

    if (!token && !state.reapplyMode) {
      var recovered = await tryRecoverPendingToken();
      if (recovered) {
        token = recovered.token;
      }
    }

    if (!token || state.reapplyMode) {
      renderP4();
      return;
    }

    return runPunchWithQr(qr);
  }

  function canRetryQrNow() {
    return !!(
      state.lastRetryFn &&
      state.pendingQr &&
      state.pendingQrScannedAt > 0 &&
      Date.now() - state.pendingQrScannedAt <= RETRY_QR_WINDOW_MS
    );
  }

  async function runPunchWithQr(qr, isRetry, opts) {
    var isConfirmed = !!(opts && opts.confirmed === true);
    var reusedLoc = opts && opts.loc ? opts.loc : null;
    if (opts && opts.loc) opts.loc = null;

    state.pendingQr = qr;
    if (!state.pendingQrScannedAt) state.pendingQrScannedAt = Date.now();
    state.lastRetryFn = function () {
      return runPunchWithQr(qr, true, isConfirmed ? { confirmed: true } : undefined);
    };

    var loc = null;
    if (reusedLoc) {
      renderLoading('正在送出打卡…');
      loc = reusedLoc;
      reusedLoc = null;
    } else {
      renderLoading('正在確認位置…');
      if (isRetry) {
        var pair = await Promise.all([getLocationSampled(), delayMs(350)]);
        loc = pair[0];
      } else {
        loc = await getLocationSampled();
      }
      if (!loc || loc.code === 'CANCELLED') {
        return;
      }
      if (!loc.ok) {
        renderP3({
          code: loc.code,
          permissionState: loc.permissionState,
          isRetry: !!isRetry
        });
        return;
      }
    }

    var sampledAccuracy = typeof loc.accuracy === 'number' && isFinite(loc.accuracy) ? loc.accuracy : null;
    var token = await getStoredToken();
    // 經緯度只送給伺服器計算距離，不保留在任何狀態或儲存空間
    var payload = {
      action: 'punch',
      token: token,
      site: qr.site,
      v: qr.v,
      k: qr.k,
      lat: loc.lat,
      lng: loc.lng,
      accuracy: loc.accuracy,
      confirmFlow: 2
    };
    if (isConfirmed) {
      payload.confirmed = true;
    }
    var res = await callApi(payload);
    var confirmLoc =
      res && res.ok && res.needConfirm
        ? { lat: loc.lat, lng: loc.lng, accuracy: loc.accuracy }
        : null;
    loc = null;

    if (!res || !res.ok) {
      var errPayload = res || { code: 'SERVER_ERROR' };
      var code = errPayload.code || 'SERVER_ERROR';
      if (code === 'NOT_BOUND') {
        renderP4();
        return;
      }
      if (code === 'LOW_ACCURACY' && sampledAccuracy !== null) {
        errPayload.accuracy = sampledAccuracy;
      }
      renderP3(errPayload);
      return;
    }

    if (res.needConfirm) {
      renderPunchConfirm(qr, res, confirmLoc);
      confirmLoc = null;
      return;
    }

    // 待核准手機打卡 → 顯示 P6 樣式（SPEC §6.2、v1.53 §6.9）
    if (res.isPendingBinding || res.status === '待核准') {
      renderP6({
        mode: 'pending_punch',
        staffName: res.staffName,
        punchType: res.punchType,
        time: res.time,
        date: res.date,
        isUnscheduled: res.isUnscheduled,
        isDuplicate: !!res.isDuplicate,
        punchRecorded: true,
        punchId: res.punchId
      });
      return;
    }

    renderP2(res);
  }

  // ===== 畫面：打卡前先確認（SPEC v1.62 §6.10） =====
  function renderPunchConfirm(qr, res, initialLoc) {
    clearTimersAndCamera();
    state.currentScreen = 'PUNCH_CONFIRM';
    setTheme('');
    elScreen.textContent = '';
    appendBrand();

    // 座標只存區域變數（closure），絕不放進 state 或任何 storage
    var cachedLoc =
      initialLoc &&
      typeof initialLoc.lat === 'number' &&
      typeof initialLoc.lng === 'number'
        ? { lat: initialLoc.lat, lng: initialLoc.lng, accuracy: initialLoc.accuracy }
        : null;
    var decided = false;
    var expiryTimer = null;

    function cleanupConfirm() {
      cachedLoc = null;
      if (expiryTimer !== null) {
        window.clearTimeout(expiryTimer);
        expiryTimer = null;
      }
      if (typeof window.removeEventListener === 'function') {
        window.removeEventListener('pagehide', onPageHide);
      }
      if (typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (activeConfirmCleanup === cleanupConfirm) {
        activeConfirmCleanup = null;
      }
    }

    function onPageHide() {
      cleanupConfirm();
    }

    function onVisibilityChange() {
      if (document.hidden) {
        cleanupConfirm();
      }
    }

    activeConfirmCleanup = cleanupConfirm;
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', onPageHide);
    }
    if (typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    expiryTimer = window.setTimeout(cleanupConfirm, RETRY_QR_WINDOW_MS);

    var savedEntryMode = state.entryMode;
    var title = '要再打一次卡嗎？';
    var bodyText = '現在打的這張會記為下班卡。';
    var primaryLabel = '不打了';
    var secondaryLabel = '還是要打卡';
    var confirmType = res && res.confirmType;
    var isLateClockIn = false;

    if (confirmType === 'duplicate') {
      var dupTime = String((res && res.duplicateOfTime) || '').trim();
      if (dupTime) {
        title = '你剛剛已經打過卡了';
        bodyText = '你在 ' + dupTime + ' 已經打過卡了，不用再打。';
      }
    } else if (confirmType === 'earlyOut') {
      var earlyMin =
        res && typeof res.earlyMinutes === 'number' && isFinite(res.earlyMinutes)
          ? res.earlyMinutes
          : 0;
      if (earlyMin > 0) {
        var ciTime = String((res && res.clockInTime) || '').trim();
        var lines = [];
        if (ciTime) {
          lines.push('你今天 ' + ciTime + ' 已經打過上班卡。');
        }
        lines.push('現在打的這張會記為下班卡，');
        lines.push('比班別早 ' + formatDurationMinutes(earlyMin) + '。');
        bodyText = lines.join('\n');
      }
    } else if (confirmType === 'lateClockIn') {
      var lateMin =
        res && typeof res.lateMinutes === 'number' && isFinite(res.lateMinutes)
          ? res.lateMinutes
          : 0;
      var curT = String((res && res.currentTime) || '').trim();
      var shiftStart = String((res && res.shiftStartTime) || '').trim();
      if (lateMin > 0 && curT && shiftStart && res && res.date) {
        isLateClockIn = true;
        title = '忘記打上班卡了嗎？';
        bodyText =
          '現在是 ' +
          curT +
          '，比今天上班時間（' +
          shiftStart +
          '）晚了 ' +
          formatDurationMinutes(lateMin) +
          '。\n請問你是上班時忘了打卡，還是剛到班？';
        primaryLabel = '忘了打上班卡，申請補登';
        secondaryLabel = '我剛到班，現在打卡';
      }
    } else if (confirmType === 'pendingClockInBackfill') {
      var pendingT = String((res && res.pendingTime) || '').trim();
      if (pendingT) {
        title = '今天已經申請上班補登了';
        bodyText =
          '你今天已經送出上班補登申請（' +
          pendingT +
          '，待總務處核准），不用再打卡。\n下班時再掃 QR 即可。';
        primaryLabel = '知道了（不打卡）';
        secondaryLabel = '還是要現在打卡';
      }
    }

    showModal(title, bodyText, [
      {
        label: primaryLabel,
        style: 'pri',
        onClick: function () {
          if (decided) return;
          decided = true;
          cleanupConfirm();
          state.pendingQr = null;
          state.pendingQrScannedAt = 0;
          state.lastRetryFn = null;
          if (isLateClockIn) {
            var dayDate = String((res && res.date) || '').trim();
            var dayWd = String((res && res.weekday) || '').trim();
            var staffNm = String((res && res.staffName) || '').trim();
            openBackfillApplyModal(
              { yearMonth: dayDate.slice(0, 7) },
              { date: dayDate, weekday: dayWd, inDisplay: '', outDisplay: '' },
              '上班',
              {
                defaultReason: '忘記打卡',
                timeSubHint: '必填，請填寫實際到班時間（不能晚於現在）',
                onCancel: function () {
                  renderPunchSkipped();
                },
                onSuccess: function (submittedTime) {
                  renderBackfillSubmitted({
                    date: dayDate,
                    weekday: dayWd,
                    time: submittedTime,
                    staffName: staffNm,
                    entryMode: savedEntryMode
                  });
                }
              }
            );
            return;
          }
          renderPunchSkipped();
        }
      },
      {
        label: secondaryLabel,
        style: 'sec',
        onClick: function () {
          if (decided) return;
          decided = true;
          var locToUse = cachedLoc;
          cleanupConfirm();
          if (locToUse) {
            runPunchWithQr(qr, false, { confirmed: true, loc: locToUse });
            locToUse = null;
            return;
          }
          if (
            state.pendingQrScannedAt > 0 &&
            Date.now() - state.pendingQrScannedAt <= RETRY_QR_WINDOW_MS
          ) {
            runPunchWithQr(qr, false, { confirmed: true });
            return;
          }
          state.entryMode = 'app';
          enterP1();
        }
      }
    ]);
  }

  // ===== 畫面：P2 成功 =====
  function renderP2(res) {
    clearTimersAndCamera();
    state.currentScreen = 'P2';
    setTheme('ok');
    vibrate(80);
    elScreen.textContent = '';
    appendBrand();

    elScreen.appendChild(el('div', { className: 'status-icon ok', text: '✓' }));
    elScreen.appendChild(
      el('div', { className: 'title-lg', text: res.title || res.punchType + '打卡完成' })
    );

    if (res.isUnscheduled) {
      elScreen.appendChild(
        el('div', null, [
          el('span', { className: 'pill warn', text: '今天沒有排班，已記錄並通知管理者' })
        ])
      );
    }

    elScreen.appendChild(el('div', { className: 'big-time', text: res.time || '' }));
    elScreen.appendChild(
      el('div', {
        text: (res.staffName || '') + '　·　' + formatDisplayDate(res.date, res.weekday)
      })
    );

    if (res.lateMinutes > 0) {
      elScreen.appendChild(
        el('div', null, [
          el('span', { className: 'pill warn', text: '比班別晚 ' + formatDurationMinutes(res.lateMinutes) })
        ])
      );
    } else if (res.earlyMinutes > 0) {
      elScreen.appendChild(
        el('div', null, [
          el('span', { className: 'pill warn', text: '比班別早 ' + formatDurationMinutes(res.earlyMinutes) })
        ])
      );
    }

    var hasEarlyBox = res.showEarlyHint === true;
    if (hasEarlyBox) {
      var ciTime = String(res.clockInTime || '').trim();
      var earlyTitle = el('b');
      if (ciTime) {
        earlyTitle.appendChild(document.createTextNode('你今天 ' + ciTime + ' 已經打過上班卡，'));
        earlyTitle.appendChild(el('br'));
        earlyTitle.appendChild(document.createTextNode('這張記為下班卡'));
      } else {
        earlyTitle.textContent = '這張記為下班卡';
      }
      elScreen.appendChild(
        el('div', { className: 'early-remind' }, [
          el('i', { 'aria-hidden': 'true', text: '!' }),
          el('div', null, [
            earlyTitle,
            el('p', null, [
              el('b', { text: '還沒要下班：' }),
              el('br'),
              document.createTextNode('下班時再打一次卡，會以最後一次為準')
            ]),
            el('p', null, [
              el('b', { text: '現在就要下班：' }),
              document.createTextNode('不用再做什麼')
            ])
          ])
        ])
      );
    }

    if (res.showLateFirstHint === true) {
      elScreen.appendChild(
        el('div', {
          className: 'early-hint late-first-hint',
          text: '今天第一次打卡已經過了上班時段，系統記為下班卡。如果你是現在才到，請到下方「我的打卡卡片」申請補登上班時間。'
        })
      );
    }

    if (res.isDuplicate && res.duplicateOfTime) {
      elScreen.appendChild(
        el('div', null, [
          el('span', {
            className: 'pill info',
            text: '你在 ' + res.duplicateOfTime + ' 已經打過卡了'
          })
        ])
      );
    }

    elScreen.appendChild(el('div', { className: 'spacer' }));

    // SPEC v1.46 §6.5 / v1.47 #115：P2 打卡問候語白色膠囊（重複打卡 isDuplicate 時不顯示）
    var greetingText = '';
    try {
      if (!res.isDuplicate && window.PunchClockGreeting && typeof window.PunchClockGreeting.pickPunchGreeting === 'function') {
        greetingText = window.PunchClockGreeting.pickPunchGreeting({
          punchType: res.punchType,
          date: res.date,
          weekday: res.weekday,
          earlyMinutes: res.earlyMinutes
        });
      }
    } catch (_) {
      greetingText = '';
    }
    if (greetingText) {
      var greetingBox = el('div', { className: 'g-c' });
      greetingBox.appendChild(el('span', { text: greetingText }));
      elScreen.appendChild(greetingBox);
    }

    var distLine =
      typeof res.distance === 'number' ? '在範圍內（距離 ' + res.distance + ' 公尺）' : '在範圍內';
    var infoDiv = el('div', { style: 'font-size:13px' }, [document.createTextNode(distLine)]);

    if (state.entryMode === 'app') {
      // SPEC v1.65（使用者 2026-12-31 決定）：在 App 裡掃打完卡一律停留，不自動 3 秒跳回首頁，按「完成」才回
      elScreen.appendChild(infoDiv);
      elScreen.appendChild(
        el('button', {
          className: 'btn sec-ok',
          style: 'margin-top:12px',
          type: 'button',
          text: '完成',
          onClick: enterP1
        })
      );
    } else {
      // 方式一（內建相機開 /s）：停留在結果畫面，底部提供「再掃一次」與「我的打卡卡片」（SPEC §6.1、§6.5；v1.62 拿掉 P2 漏打卡提醒條）
      elScreen.appendChild(infoDiv);
      elScreen.appendChild(
        el('div', { className: 'btn-row' }, [
          el('button', {
            className: 'btn sec-ok',
            type: 'button',
            text: '再掃一次',
            onClick: function () {
              state.entryMode = 'app';
              enterP1();
            }
          }),
          el('button', {
            className: 'btn sec-ok',
            type: 'button',
            text: '我的打卡卡片',
            onClick: function () { openMyCard(); }
          })
        ])
      );
    }
    appendCopyright();
  }

  // ===== 畫面：P3 失敗（共用版型，文案嚴格對齊 SPEC.md §6.3） =====
  function renderP3(err) {
    clearTimersAndCamera();
    state.currentScreen = 'P3';
    setTheme('bad');
    vibrate([80, 80, 80]);
    elScreen.textContent = '';
    appendBrand();

    var code = (err && err.code) || 'SERVER_ERROR';
    var reason = '伺服器暫時無法回應';
    var retryNotice = '';
    var nextText = '請稍後再試一次，或告訴管理者。';
    var steps = null;
    var hideNoRecord = false;
    var secBtnLabel = '';
    var secBtnAction = null;
    var btnLabel = '重新掃描';
    var btnAction = function () {
      state.entryMode = 'app';
      enterP1();
    };

    if (code === 'QR_INVALID') {
      reason = '這張 QR Code 已經停用';
      nextText = '請掃描牆上最新的 QR Code，或告訴管理者。';
      btnLabel = '重新掃描';
    } else if (code === 'NO_LOCATION_PERMISSION') {
      var locVm = buildLocationDeniedViewModel({
        isIOS: isIOSDevice(),
        isStandalone: isStandaloneMode(),
        entryMode: state.entryMode,
        permissionState: err && err.permissionState,
        isRetry: !!(err && err.isRetry)
      });
      reason = locVm.reason;
      retryNotice = locVm.retryNotice;
      nextText = locVm.nextText;
      steps = locVm.steps;
      btnLabel = locVm.btnLabel;
      if (locVm.btnMode === 'retry') {
        btnAction = function () {
          if (state.lastRetryFn) state.lastRetryFn();
          else enterP1();
        };
      } else if (locVm.btnMode === 'hint_camera_rescan') {
        btnAction = function () {
          showModal(
            '請用相機重新掃描',
            '請先關掉這個瀏覽器頁面，再直接打開手機相機重新掃描牆上的 QR Code 即可完成打卡。',
            [{ label: '知道了', style: 'pri' }]
          );
        };
      } else {
        btnAction = function () {
          state.entryMode = 'app';
          enterP1();
        };
      }
    } else if (code === 'LOW_ACCURACY') {
      reason = '定位訊號不夠準';
      var accVal =
        err && typeof err.accuracy === 'number' && isFinite(err.accuracy)
          ? Math.round(err.accuracy)
          : (err && err.data && typeof err.data.accuracy === 'number' && isFinite(err.data.accuracy)
              ? Math.round(err.data.accuracy)
              : null);
      if (accVal !== null) {
        nextText = '目前誤差約 ' + accVal + ' 公尺。請走到窗邊或室外，再定位一次。';
        if (accVal >= 500) {
          nextText += '請打開 Wi-Fi（不用連上網路也可以），並確認手機已開啟「精確位置」。';
        }
      } else {
        nextText = '請走到窗邊或室外，再定位一次。';
      }
      if (canRetryQrNow()) {
        btnLabel = '再定位一次';
        btnAction = function () {
          if (canRetryQrNow()) {
            state.lastRetryFn();
          } else {
            state.entryMode = 'app';
            enterP1();
          }
        };
      } else {
        btnLabel = '重新掃描';
      }
    } else if (code === 'LOCATION_TIMEOUT') {
      reason = '暫時取不到位置';
      nextText = '請打開 Wi-Fi（不用連上網路也可以），走到窗邊或室外，再定位一次。';
      if (canRetryQrNow()) {
        btnLabel = '再定位一次';
        btnAction = function () {
          if (canRetryQrNow()) {
            state.lastRetryFn();
          } else {
            state.entryMode = 'app';
            enterP1();
          }
        };
      } else {
        btnLabel = '重新掃描';
      }
    } else if (code === 'OUT_OF_RANGE') {
      var distText =
        err && err.data && err.data.distanceText
          ? err.data.distanceText
          : (err && err.data && typeof err.data.distance === 'number'
              ? err.data.distance + ' 公尺'
              : '較遠處');
      reason = err && err.isBinding ? '不送出：請到上班地點申請' : '不在打卡範圍內';
      nextText = '你距離學校約 ' + distText + '，請到學校後再掃一次。';
      btnLabel = '重新掃描';
    } else if (code === 'NETWORK') {
      reason = '沒有網路，打卡沒有送出';
      nextText = '請確認網路後再試一次。';
      btnLabel = '重新送出';
      btnAction = function () {
        if (state.lastRetryFn) state.lastRetryFn();
        else enterP1();
      };
    } else if (code === 'UNKNOWN') {
      hideNoRecord = true;
      if (err && err.isBinding) {
        reason = '不確定申請有沒有送出';
        nextText = '沒有收到完整的結果。按「重新送出」不會重複申請。';
        btnLabel = '重新送出';
        btnAction = function () {
          if (state.lastRetryFn) state.lastRetryFn();
          else enterP1();
        };
      } else {
        reason = '不確定有沒有打上';
        nextText = '沒有收到完整的結果。請先到「我的打卡卡片」看看，沒有這次的紀錄再重打一次。手機還在等候核准的話，請告訴管理者幫忙確認，先不要重掃。';
        btnLabel = '看我的打卡卡片';
        btnAction = function () {
          openMyCard();
        };
        secBtnLabel = '回到掃描';
        secBtnAction = function () {
          state.entryMode = 'app';
          enterP1();
        };
      }
    } else if (code === 'DEVICE_DISABLED') {
      reason = '這支手機已停用';
      nextText = '你的打卡已改到另一支手機。如有疑問請告訴管理者。';
      btnLabel = '重新申請綁定';
      btnAction = function () {
        state.reapplyMode = true;
        if (state.pendingQr) {
          renderP4();
        } else {
          enterP1();
        }
      };
    } else if (code === 'ALREADY_BOUND') {
      reason = '無法重複申請綁定';
      nextText = (err && err.message) || '這支手機已經綁定，如需更改請告訴管理者。';
      btnLabel = '回到首頁';
    } else if (code === 'ALREADY_PENDING') {
      reason = '已有申請等候中';
      nextText = '請等候管理者核准，如有疑問請告訴管理者。';
      btnLabel = '回到首頁';
    } else if (code === 'STAFF_INACTIVE') {
      reason = '人員帳號已停用';
      nextText = '如有疑問請告訴管理者。';
      btnLabel = '回到首頁';
    } else {
      reason = (err && err.message) || '伺服器暫時無法回應';
      nextText = '請稍後再試一次，或告訴管理者。';
      btnLabel = '重新掃描';
    }

    var isUnknown = code === 'UNKNOWN';
    var iconCls = isUnknown ? 'status-icon warn' : 'status-icon bad';
    var iconText = isUnknown ? '?' : '✕';
    var titleText = isUnknown
      ? (err && err.isBinding ? '申請結果不確定' : '打卡結果不確定')
      : '這次沒有打卡成功';

    elScreen.appendChild(el('div', { className: iconCls, text: iconText }));
    elScreen.appendChild(el('div', { className: 'title-lg', text: titleText }));
    elScreen.appendChild(el('div', { className: 'fail-reason', text: reason }));
    if (retryNotice) {
      elScreen.appendChild(el('div', { className: 'fail-retry-notice', text: retryNotice }));
    }
    elScreen.appendChild(el('div', { className: 'fail-next', text: nextText }));

    if (steps) {
      elScreen.appendChild(
        el(
          'ol',
          { className: 'fail-steps' },
          steps.map(function (s) {
            return el('li', { text: s });
          })
        )
      );
    }

    elScreen.appendChild(el('div', { className: 'spacer' }));
    if (!hideNoRecord) {
      elScreen.appendChild(el('div', { className: 'fail-norecord', text: '這次不會留下任何紀錄。' }));
    }
    elScreen.appendChild(
      el('button', {
        className: 'btn bad',
        type: 'button',
        text: btnLabel,
        onClick: btnAction
      })
    );
    if (secBtnLabel && secBtnAction) {
      elScreen.appendChild(
        el('button', {
          className: 'btn sec',
          type: 'button',
          text: secBtnLabel,
          onClick: secBtnAction
        })
      );
    }
    appendCopyright();
  }

  // ===== 畫面：P4 未綁定提示（含 v1.1 綁定在哪一邊說明與隱私聲明） =====
  function renderP4() {
    clearTimersAndCamera();
    state.currentScreen = 'P4';
    setTheme('');
    elScreen.textContent = '';
    appendBrand();

    elScreen.appendChild(el('div', { style: 'font-size:48px;margin-top:24px', text: '📱' }));
    elScreen.appendChild(el('div', { className: 'title-lg', text: '這支手機還沒綁定' }));

    var desc = el(
      'div',
      { style: 'font-size:15px;color:var(--ink-2);margin-top:14px;text-align:left' },
      [
        el('p', { style: 'margin:0 0 12px', text: '綁定後，這支手機就是你的打卡手機。' }),
        el('p', {
          style: 'margin:0 0 12px;font-size:14px',
          text: '如果你曾經在這支手機綁定過（例如在主畫面 App，或很久沒打卡），請直接申請，系統會當作更換手機，由管理者核准。'
        }),
        el('p', { style: 'margin:0;font-size:14px' }, [
          document.createTextNode('系統只會在這支手機的瀏覽器裡存一組隨機代碼，'),
          el('b', { text: '不會讀取' }),
          document.createTextNode('手機號碼、照片、通訊錄或任何個人資料。')
        ])
      ]
    );
    elScreen.appendChild(desc);

    elScreen.appendChild(el('div', { className: 'spacer' }));
    elScreen.appendChild(
      el('button', {
        className: 'btn pri',
        type: 'button',
        text: '現在綁定',
        onClick: openP5
      })
    );
    elScreen.appendChild(
      el('button', {
        className: 'btn sec',
        type: 'button',
        text: '先不要',
        onClick: function () {
          state.reapplyMode = false;
          state.entryMode = 'app';
          enterP1();
        }
      })
    );
    appendCopyright();
  }

  // ===== 畫面：P5 選姓名 =====
  async function openP5() {
    var qr = state.pendingQr;
    if (!qr || !qr.site || !qr.v || !qr.k) {
      state.entryMode = 'app';
      enterP1();
      return;
    }
    renderLoading('讀取人員名單…');
    var res = await callApi({
      action: 'roster',
      site: qr.site,
      v: qr.v,
      k: qr.k
    });
    if (!res || !res.ok) {
      state.lastRetryFn = openP5;
      var rosterErr = !res || res.code === 'UNKNOWN' ? { code: 'NETWORK' } : res;
      renderP3(rosterErr);
      return;
    }
    state.roster = res.roster || [];
    state.selectedStaffId = null;
    renderP5();
  }

  function renderP5() {
    clearTimersAndCamera();
    state.currentScreen = 'P5';
    setTheme('');
    elScreen.classList.add('left');
    elScreen.textContent = '';
    appendBrand();

    elScreen.appendChild(
      el('button', {
        className: 'back-link',
        type: 'button',
        text: '‹ 返回',
        onClick: renderP4
      })
    );
    elScreen.appendChild(el('div', { className: 'title-lg', text: '你是哪一位？' }));
    elScreen.appendChild(
      el('div', { className: 'who', text: '點選你的名字，送出後由管理者核准。' })
    );

    var submitBtn = el('button', {
      className: 'btn pri',
      type: 'button',
      text: '送出申請',
      disabled: !state.selectedStaffId ? '' : null,
      onClick: function () {
        submitBinding(false);
      }
    });

    if (state.roster.length === 0) {
      elScreen.appendChild(
        el('div', {
          className: 'info-card',
          style: 'border:1px solid var(--line)',
          text: '目前名單中尚未建立人員，請通知管理者先在後台新增人員。'
        })
      );
    } else {
      var listEl = el('div', { className: 'namelist' });
      state.roster.forEach(function (person) {
        var isSelected = state.selectedStaffId === person.staff_id;
        var isPending = person.tag === '申請中';
        var isBound = person.tag === '已綁定';

        var rightEl = null;
        if (isSelected) {
          rightEl = el('span', { style: 'color:var(--ink);font-size:18px', text: '●' });
        } else if (isPending) {
          rightEl = el('span', { className: 'tag pending', text: '申請中' });
        } else if (isBound) {
          rightEl = el('span', { className: 'tag bound', text: '已綁定' });
        }

        var item = el(
          'button',
          {
            className:
              'name-item' +
              (isSelected ? ' selected' : '') +
              (isPending ? ' pending-disabled' : ''),
            type: 'button',
            onClick: function () {
              if (isPending) {
                showModal('無法重複申請', '已有申請等候中，請等候管理者核准。', [
                  { label: '知道了', style: 'pri' }
                ]);
                return;
              }
              if (isBound) {
                showModal(
                  '申請更換手機',
                  person.name + '已綁定其他手機，要申請改用這支手機嗎？',
                  [
                    {
                      label: '是的，申請改用這支手機',
                      style: 'pri',
                      onClick: function () {
                        state.selectedStaffId = person.staff_id;
                        renderP5();
                      }
                    },
                    { label: '取消', style: 'sec' }
                  ]
                );
                return;
              }
              state.selectedStaffId = person.staff_id;
              renderP5();
            }
          },
          [el('span', { text: person.name }), rightEl]
        );
        listEl.appendChild(item);
      });
      elScreen.appendChild(listEl);
    }

    elScreen.appendChild(el('div', { className: 'spacer' }));
    elScreen.appendChild(submitBtn);
    appendCopyright();
  }

  async function submitBinding(isRetry) {
    if (!state.selectedStaffId || !state.pendingQr) return;
    if (!state.pendingQrScannedAt) state.pendingQrScannedAt = Date.now();
    state.lastRetryFn = function () {
      return submitBinding(true);
    };
    renderLoading('正在確認位置…');

    var loc;
    if (isRetry) {
      var pair = await Promise.all([getLocationSampled(), delayMs(350)]);
      loc = pair[0];
    } else {
      loc = await getLocationSampled();
    }
    if (!loc || loc.code === 'CANCELLED') {
      return;
    }
    if (!loc.ok) {
      renderP3({
        code: loc.code,
        permissionState: loc.permissionState,
        isRetry: !!isRetry
      });
      return;
    }

    var sampledAccuracy = typeof loc.accuracy === 'number' && isFinite(loc.accuracy) ? loc.accuracy : null;
    // 依 SPEC.md v1.3：若瀏覽器中已有通行碼，申請綁定時一定要一併送出
    var existingToken = await getStoredToken();
    var pendingToken = getOrCreatePendingToken(state.selectedStaffId);
    var payload = {
      action: 'requestBinding',
      staff_id: state.selectedStaffId,
      site: state.pendingQr.site,
      v: state.pendingQr.v,
      k: state.pendingQr.k,
      lat: loc.lat,
      lng: loc.lng,
      accuracy: loc.accuracy,
      deviceDesc: getSimplifiedDeviceDesc(),
      pendingToken: pendingToken,
      supportsApplyOnly: true
    };
    if (existingToken) {
      payload.token = existingToken;
    }
    loc = null;

    var res = await callApi(payload);
    if (!res || !res.ok) {
      var errObj = res || { code: 'SERVER_ERROR' };
      errObj.isBinding = true;
      if (errObj.code === 'LOW_ACCURACY' && sampledAccuracy !== null) {
        errObj.accuracy = sampledAccuracy;
      }
      renderP3(errObj);
      return;
    }

    state.reapplyMode = false;
    await saveStoredToken(res.token);
    clearPendingToken();
    if (res.alreadyActive) {
      renderAlreadyActiveBound();
      return;
    }
    renderP6({
      mode: res.requestType === '更換手機' ? 'swap_request' : 'new_request',
      staffName: res.staffName,
      punchType: res.punchType,
      time: res.time,
      date: res.date,
      isUnscheduled: res.isUnscheduled,
      isDuplicate: !!res.isDuplicate,
      punchRecorded: res.punchRecorded,
      punchId: res.punchId
    });
  }

  function renderAlreadyActiveBound() {
    clearTimersAndCamera();
    state.currentScreen = 'ALREADY_BOUND';
    setTheme('ok');
    vibrate(80);
    elScreen.textContent = '';
    appendBrand();
    elScreen.appendChild(el('div', { className: 'status-icon ok', text: '✓' }));
    elScreen.appendChild(el('div', { className: 'title-lg', text: '這支手機已經綁定你的名字，可以直接打卡' }));
    elScreen.appendChild(el('div', { className: 'spacer' }));
    elScreen.appendChild(
      el('button', {
        className: 'btn pri',
        type: 'button',
        text: '回到掃描',
        onClick: function () {
          state.entryMode = 'app';
          enterP1();
        }
      })
    );
    appendCopyright();
  }

  // ===== 畫面：P6 申請已送出（待核准） =====
  function renderP6(info) {
    clearTimersAndCamera();
    state.currentScreen = 'P6';
    setTheme('warn');
    vibrate(80);
    elScreen.textContent = '';
    appendBrand();

    var title = '已送出綁定申請';
    if (info.mode === 'swap_request') title = '已送出更換手機申請';
    else if (info.mode === 'pending_punch') title = '打卡已記錄（待核准）';

    elScreen.appendChild(el('div', { className: 'status-icon warn', text: '⏳' }));
    elScreen.appendChild(el('div', { className: 'title-lg', text: title }));
    elScreen.appendChild(
      el('div', {
        style: 'font-size:15px;margin-top:8px;color:#6E4A12',
        text: (info.staffName || '') + '　·　等候管理者核准'
      })
    );

    if (info.mode === 'swap_request') {
      elScreen.appendChild(
        el('div', {
          style: 'font-size:13px;margin-top:4px;color:#6E4A12',
          text: '核准後舊手機將停用'
        })
      );
    }

    // SPEC v1.53 §6.9：沒有附卡的判斷為 punchRecorded === false；舊 API 無此欄位時看 punchId 是否為空
    var hasPunch;
    if (typeof info.punchRecorded === 'boolean') {
      hasPunch = info.punchRecorded;
    } else {
      hasPunch = !!(info.punchId && String(info.punchId).trim());
    }

    var cardChildren;
    if (!hasPunch) {
      cardChildren = [
        document.createTextNode('這次沒有新增打卡。'),
        el('br'),
        el('span', {
          style: 'color:var(--warn)',
          text: '如果現在就要下班，請告訴管理者。'
        })
      ];
    } else {
      var timeLabel = info.time || '';
      if (info.date && /^\d{4}-\d{2}-\d{2}$/.test(String(info.date))) {
        var nowDt = new Date();
        var todayLocal =
          nowDt.getFullYear() +
          '-' +
          (nowDt.getMonth() + 1 < 10 ? '0' + (nowDt.getMonth() + 1) : nowDt.getMonth() + 1) +
          '-' +
          (nowDt.getDate() < 10 ? '0' + nowDt.getDate() : nowDt.getDate());
        if (String(info.date) !== todayLocal) {
          timeLabel = formatShortMD(info.date) + (timeLabel ? ' ' + timeLabel : '');
        }
      }
      cardChildren = [
        document.createTextNode('這次打卡已記錄：'),
        el('b', {
          className: 'mono',
          text: timeLabel
        }),
        el('br')
      ];
      if (info.isUnscheduled) {
        cardChildren.push(
          el('span', {
            style: 'color:var(--warn);font-weight:600',
            text: '今天沒有排班，已記錄並通知管理者。'
          }),
          el('br')
        );
      }
      cardChildren.push(
        el('span', {
          style: 'color:var(--warn)',
          text: info.isDuplicate ? '這是重複打卡，不列入出勤計算。' : '核准後自動生效，不需要重新打卡。'
        })
      );
    }
    elScreen.appendChild(el('div', { className: 'info-card' }, cardChildren));

    elScreen.appendChild(el('div', { className: 'spacer' }));
    elScreen.appendChild(
      el('div', {
        style: 'font-size:13px;color:#6E4A12;margin-bottom:12px',
        text: '核准前每次打卡都會先記為「待核准」'
      })
    );

    if (state.entryMode === 'url') {
      elScreen.appendChild(
        el('div', { className: 'btn-row' }, [
          el('button', {
            className: 'btn sec-warn',
            type: 'button',
            text: '再掃一次',
            onClick: function () {
              state.entryMode = 'app';
              enterP1();
            }
          }),
          el('button', {
            className: 'btn sec-warn',
            type: 'button',
            text: '我的打卡卡片',
            onClick: function () { openMyCard(); }
          })
        ])
      );
    } else {
      elScreen.appendChild(
        el('button', {
          className: 'btn sec-warn',
          type: 'button',
          text: '完成',
          onClick: enterP1
        })
      );
    }
    appendCopyright();
  }

  // ===== 隱藏測試模式設定畫面（僅能手動輸入 ?test-setup=1 進入，畫面無任何連結） =====
  function renderTestSetup() {
    clearTimersAndCamera();
    state.currentScreen = 'TEST_SETUP';
    setTheme('');
    elScreen.classList.add('left');
    elScreen.textContent = '';

    elScreen.appendChild(el('div', { className: 'title-lg', text: '測試環境設定' }));
    elScreen.appendChild(
      el('p', {
        className: 'who',
        text: '請貼上本機 DEPLOYMENT.md 中的測試 Apps Script 網址（必須以 https://script.google.com/macros/s/ 開頭、/exec 結尾）。測試與正式通行碼會分開存放，切換時不清除任何資料。'
      })
    );

    var input = el('input', {
      className: 'setup-input',
      type: 'url',
      inputmode: 'url',
      autocomplete: 'off',
      placeholder: 'https://script.google.com/macros/s/.../exec'
    });
    input.value = getTestApiUrl();

    var errEl = el('div', { className: 'setup-error' });

    elScreen.appendChild(input);
    elScreen.appendChild(errEl);

    elScreen.appendChild(
      el('button', {
        className: 'btn pri',
        type: 'button',
        text: '切換為測試環境',
        onClick: function () {
          var val = input.value.trim();
          if (!APPS_SCRIPT_URL_RE.test(val)) {
            errEl.textContent =
              '網址格式不符：只接受 https://script.google.com/macros/s/.../exec 格式的 Apps Script 網址。';
            return;
          }
          if (val === PROD_API_URL) {
            errEl.textContent = '這是正式環境網址，請貼上「測試用」的 Apps Script 網址。';
            return;
          }
          errEl.textContent = '';
          try {
            window.localStorage.setItem(TEST_API_URL_KEY, val);
          } catch (_) {}
          syncTestBanner();
          state.statusData = null;
          state.p1StatusInFlight = null;
          state.p8StatusInFlight = null;
          state.p8CardInFlight = null;
          enterP1();
        }
      })
    );

    elScreen.appendChild(
      el('button', {
        className: 'btn sec',
        type: 'button',
        text: '切回正式環境（不清除任何通行碼）',
        onClick: function () {
          try {
            window.localStorage.removeItem(TEST_API_URL_KEY);
          } catch (_) {}
          syncTestBanner();
          state.statusData = null;
          state.p1StatusInFlight = null;
          state.p8StatusInFlight = null;
          state.p8CardInFlight = null;
          enterP1();
        }
      })
    );
  }

  // ===== 手冊模式專用渲染介面（僅於手冊頁載入時開放；不改畫面內容與打卡邏輯） =====
  function renderForManual(targetEl, spec) {
    if (!isManualMode() || !targetEl || !spec) return;
    var prevScreen = elScreen;
    var prevCurrentScreen = state.currentScreen;
    var prevEntryMode = state.entryMode;
    var prevStatusData = state.statusData;
    var prevRoster = state.roster;
    var prevSelectedStaffId = state.selectedStaffId;
    var prevPendingQr = state.pendingQr;
    var prevPendingQrScannedAt = state.pendingQrScannedAt;
    var prevLastRetryFn = state.lastRetryFn;
    var prevReapplyMode = state.reapplyMode;
    var prevP8ToastMsg = state.p8ToastMsg;
    var prevOverrides = manualOverrides;

    elScreen = targetEl;
    manualOverrides = spec.overrides || null;
    if (spec.entryMode) state.entryMode = spec.entryMode;
    if ('statusData' in spec) state.statusData = spec.statusData;
    if ('roster' in spec) state.roster = spec.roster;
    if ('selectedStaffId' in spec) state.selectedStaffId = spec.selectedStaffId;
    if ('reapplyMode' in spec) state.reapplyMode = !!spec.reapplyMode;
    state.p8ToastMsg = spec.p8ToastMsg || '';
    if (spec.canRetryQr) {
      state.pendingQr = { site: 'DEMO', v: '1', k: 'demo' };
      state.pendingQrScannedAt = Date.now();
      state.lastRetryFn = function () {};
    } else {
      state.pendingQr = null;
      state.pendingQrScannedAt = 0;
      state.lastRetryFn = null;
    }

    try {
      if (spec.screen === 'P1') {
        renderP1Screen();
      } else if (spec.screen === 'P2') {
        renderP2(spec.data || {});
      } else if (spec.screen === 'P3') {
        renderP3(spec.data || {});
      } else if (spec.screen === 'P4') {
        renderP4();
      } else if (spec.screen === 'P5') {
        renderP5();
      } else if (spec.screen === 'P6') {
        renderP6(spec.data || {});
      } else if (spec.screen === 'P8') {
        renderP8(spec.data || {});
      } else if (spec.screen === 'BF_APPLY') {
        renderManualBackfillApply(spec.data || {});
      } else if (spec.screen === 'BF_PENDING') {
        renderManualBackfillPending(spec.data || {});
      }
      var btns = targetEl.querySelectorAll('button');
      for (var i = 0; i < btns.length; i++) {
        btns[i].setAttribute('tabindex', '-1');
      }
      var inputs = targetEl.querySelectorAll('input');
      for (var j = 0; j < inputs.length; j++) {
        inputs[j].setAttribute('tabindex', '-1');
        inputs[j].setAttribute('readonly', 'readonly');
      }
    } finally {
      elScreen = prevScreen;
      state.currentScreen = prevCurrentScreen;
      state.entryMode = prevEntryMode;
      state.statusData = prevStatusData;
      state.roster = prevRoster;
      state.selectedStaffId = prevSelectedStaffId;
      state.pendingQr = prevPendingQr;
      state.pendingQrScannedAt = prevPendingQrScannedAt;
      state.lastRetryFn = prevLastRetryFn;
      state.reapplyMode = prevReapplyMode;
      state.p8ToastMsg = prevP8ToastMsg;
      manualOverrides = prevOverrides;
    }
  }

  function renderManualBackfillApply(d) {
    setTheme('');
    elScreen.textContent = '';
    var wrap = el('div', { className: 'bf-sheet-wrap' });
    var modal = el('div', { className: 'bf-modal' });
    modal.appendChild(el('h3', { text: '申請補登　' + (d.dateLabel || '12/15（二）下班') }));
    modal.appendChild(el('div', { className: 'bf-lab', text: '實際時間' }));
    var timeInput = el('input', { className: 'bf-time-input', type: 'text', value: d.time || '16:35' });
    timeInput.value = d.time || '16:35';
    modal.appendChild(timeInput);
    modal.appendChild(el('div', { className: 'bf-lab', text: '原因' }));
    var opts = ['忘記打卡', '手機沒電或沒帶', '手機或網路問題', '其他'];
    var sel = d.selectedReason || '忘記打卡';
    opts.forEach(function (label) {
      modal.appendChild(el('button', { className: label === sel ? 'bf-opt on' : 'bf-opt', type: 'button' }, [el('i'), document.createTextNode(label)]));
    });
    modal.appendChild(el('div', { className: 'bf-hint', text: '送出後由總務處核准' }));
    modal.appendChild(el('div', { className: 'bf-btns' }, [
      el('button', { className: 'bf-btn sec', type: 'button', text: '取消' }),
      el('button', { className: 'bf-btn pri', type: 'button', text: '送出申請' })
    ]));
    wrap.appendChild(modal);
    elScreen.appendChild(wrap);
  }

  function renderManualBackfillPending(d) {
    setTheme('');
    elScreen.textContent = '';
    var wrap = el('div', { className: 'bf-sheet-wrap' });
    var modal = el('div', { className: 'bf-modal' });
    modal.appendChild(el('h3', { text: '補登申請　' + (d.dateLabel || '12/15（二）下班') }));
    modal.appendChild(el('dl', { className: 'bf-dl' }, [
      el('dt', { text: '狀態' }),
      el('dd', null, [el('span', { className: 'bf-state', text: '待總務處核准' })]),
      el('dt', { text: '實際時間' }),
      el('dd', { className: 'mono', text: d.time || '16:35' }),
      el('dt', { text: '原因' }),
      el('dd', { text: d.reason || '忘記打卡' }),
      el('dt', { text: '送出' }),
      el('dd', { text: d.submittedAt || '12/16 08:00' })
    ]));
    modal.appendChild(el('div', { className: 'bf-err', text: '確定撤回這筆申請？再按一次確認撤回。' }));
    modal.appendChild(el('div', { className: 'bf-btns' }, [
      el('button', { className: 'bf-btn sec', type: 'button', text: '關閉' }),
      el('button', { className: 'bf-btn warn', type: 'button', text: '確定撤回' })
    ]));
    wrap.appendChild(modal);
    elScreen.appendChild(wrap);
  }

  // ===== 啟動流程 =====
  async function boot() {
    if (isManualMode()) return;
    syncTestBanner();

    if ('serviceWorker' in navigator && window.isSecureContext) {
      var swPath = document.body.getAttribute('data-entry') === 'url' ? '../sw.js' : './sw.js';
      navigator.serviceWorker.register(swPath, { updateViaCache: 'none' }).catch(function () {});
    }

    var params = new URLSearchParams(window.location.search);
    var isTestSetup = params.get('test-setup') === '1';
    var site = (params.get('site') || '').trim();
    var v = (params.get('v') || '').trim();
    var k = (params.get('k') || '').trim();

    // 依 SPEC.md §6.1：讀取網址參數後立刻用 history.replaceState 移除，重新整理或加書籤絕不重複打卡
    if (window.location.search) {
      try {
        window.history.replaceState(null, '', window.location.pathname);
      } catch (_) {}
    }

    if (isTestSetup) {
      renderTestSetup();
      return;
    }

    if (site && v && k) {
      state.entryMode = 'url';
      handleScannedQr({ site: site, v: v, k: k });
      return;
    }

    // 沒有 QR 參數（例如開啟主畫面 App，或在 /s 打卡後按重新整理）→ 進入 P1，絕不自動重複打卡
    state.entryMode = 'app';
    enterP1();
  }

  if (isManualMode()) {
    window.PunchClockManual = {
      renderScreen: renderForManual,
      isManualMode: isManualMode,
      probeGuards: function () {
        getTestApiUrl();
        getStoredToken();
        saveStoredToken('demo-probe');
        openTokenDb();
        callApi({ action: 'status' });
        getLocationSampled();
        queryGeoPermissionState();
        initBarcodeDetector();
        startCameraInto(null, function () {}, function () {});
        enterP1();
        vibrate(80);
        delayMs(1000);
        syncTestBanner();
        showModal('t', 'b', []);
      }
    };
  } else {
    document.addEventListener('visibilitychange', function () {
      if (document.hidden && state.isScanning) {
        stopCamera();
      }
    });
    window.addEventListener('pagehide', clearTimersAndCamera);
    boot();
  }
})();

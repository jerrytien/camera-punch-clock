(function () {
  'use strict';

  const STORAGE_KEY_API_URL = 'punch_stage1_api_url';

  const elEnvMode = document.getElementById('env-mode');
  const elEnvHttps = document.getElementById('env-https');
  const elEnvScanner = document.getElementById('env-scanner');

  const elStatusQr = document.getElementById('status-qr');
  const elStatusGeo = document.getElementById('status-geo');
  const elStatusApi = document.getElementById('status-api');

  const btnScanStart = document.getElementById('btn-scan-start');
  const btnScanStop = document.getElementById('btn-scan-stop');
  const videoWrap = document.getElementById('video-wrap');
  const video = document.getElementById('video');
  const resultQr = document.getElementById('result-qr');

  const btnGeo = document.getElementById('btn-geo');
  const resultGeo = document.getElementById('result-geo');

  const inputApiUrl = document.getElementById('api-url');
  const btnApi = document.getElementById('btn-api');
  const resultApi = document.getElementById('result-api');

  let mediaStream = null;
  let scanTimer = null;
  let barcodeDetector = null;
  let useNativeDetector = false;
  let offscreenCanvas = null;
  let offscreenCtx = null;
  let isScanning = false;

  function setBadge(el, type, text) {
    el.className = 'badge ' + type;
    el.textContent = text;
  }

  function showResult(el, type, title, detailLines) {
    el.className = 'result show ' + type;
    el.textContent = '';

    const titleDiv = document.createElement('div');
    titleDiv.className = 'result-title';
    titleDiv.textContent = title;
    el.appendChild(titleDiv);

    detailLines.forEach((line) => {
      const p = document.createElement('div');
      if (line.mono) p.className = 'mono';
      p.textContent = line.text;
      el.appendChild(p);
    });
  }

  function isStandaloneMode() {
    return (
      window.navigator.standalone === true ||
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)
    );
  }

  async function initEnvironment() {
    if (isStandaloneMode()) {
      setBadge(elEnvMode, 'ok', '已從主畫面開啟');
    } else {
      setBadge(elEnvMode, 'warn', '一般瀏覽器（iPhone 請從主畫面開啟）');
    }

    const isSecure =
      window.isSecureContext ||
      window.location.protocol === 'https:' ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1';
    if (isSecure) {
      setBadge(elEnvHttps, 'ok', '正常（HTTPS）');
    } else {
      setBadge(elEnvHttps, 'bad', '非 HTTPS（相機與定位將無法使用）');
    }

    if ('BarcodeDetector' in window) {
      try {
        const formats = await window.BarcodeDetector.getSupportedFormats();
        if (Array.isArray(formats) && formats.includes('qr_code')) {
          barcodeDetector = new window.BarcodeDetector({ formats: ['qr_code'] });
          useNativeDetector = true;
        }
      } catch (_) {
        barcodeDetector = null;
        useNativeDetector = false;
      }
    }

    if (useNativeDetector) {
      setBadge(elEnvScanner, 'ok', '內建 BarcodeDetector');
    } else if (typeof window.jsQR === 'function') {
      setBadge(elEnvScanner, 'ok', '本地 jsQR');
    } else {
      setBadge(elEnvScanner, 'bad', '無法載入掃描引擎');
    }

    try {
      const savedUrl = window.localStorage.getItem(STORAGE_KEY_API_URL);
      if (savedUrl) {
        inputApiUrl.value = savedUrl;
      }
    } catch (_) {
      // 忽略瀏覽器儲存限制
    }

    if ('serviceWorker' in navigator && isSecure) {
      navigator.serviceWorker
        .register('./sw.js', { updateViaCache: 'none' })
        .catch(function () {});
    }
  }

  // ===== 測試 1：相機掃描 QR Code =====
  function stopCamera() {
    isScanning = false;
    if (scanTimer) {
      window.clearTimeout(scanTimer);
      scanTimer = null;
    }
    if (mediaStream) {
      mediaStream.getTracks().forEach((track) => track.stop());
      mediaStream = null;
    }
    video.srcObject = null;
    videoWrap.classList.remove('active');
    btnScanStart.style.display = 'block';
    btnScanStop.style.display = 'none';
  }

  function decodeWithJsQR() {
    if (typeof window.jsQR !== 'function') return null;
    if (!video.videoWidth || !video.videoHeight) return null;

    const maxDim = 640;
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(1, Math.floor(video.videoWidth * scale));
    const height = Math.max(1, Math.floor(video.videoHeight * scale));

    if (!offscreenCanvas) {
      offscreenCanvas = document.createElement('canvas');
      offscreenCtx = offscreenCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (offscreenCanvas.width !== width || offscreenCanvas.height !== height) {
      offscreenCanvas.width = width;
      offscreenCanvas.height = height;
    }

    offscreenCtx.drawImage(video, 0, 0, width, height);
    const imageData = offscreenCtx.getImageData(0, 0, width, height);
    const code = window.jsQR(imageData.data, width, height, {
      inversionAttempts: 'dontInvert'
    });
    return code ? code.data : null;
  }

  async function scanLoop() {
    if (!isScanning) return;

    try {
      let decoded = null;
      if (video.readyState >= 2 && video.videoWidth > 0) {
        if (useNativeDetector && barcodeDetector) {
          try {
            const results = await barcodeDetector.detect(video);
            if (results && results.length > 0 && results[0].rawValue) {
              decoded = results[0].rawValue;
            }
          } catch (_) {
            // 若瀏覽器內建偵測發生例外，自動切換為本地 jsQR
            useNativeDetector = false;
            setBadge(elEnvScanner, 'ok', '本地 jsQR（自動切換）');
            decoded = decodeWithJsQR();
          }
        } else {
          decoded = decodeWithJsQR();
        }
      }

      if (decoded) {
        const engineName = useNativeDetector ? 'BarcodeDetector' : 'jsQR';
        stopCamera();
        setBadge(elStatusQr, 'ok', '通過');
        showResult(resultQr, 'ok', '✓ 成功掃描 QR Code', [
          { text: '使用引擎：' + engineName },
          { text: '掃描內容：' + decoded, mono: true }
        ]);
        return;
      }
    } catch (_) {
      // 忽略單一影格解碼失敗，繼續掃描下一影格
    }

    scanTimer = window.setTimeout(scanLoop, 150);
  }

  async function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setBadge(elStatusQr, 'bad', '失敗');
      showResult(resultQr, 'bad', '✕ 無法啟動相機', [
        { text: '此瀏覽器不支援相機存取，或網頁不是透過 HTTPS 開啟。' }
      ]);
      return;
    }

    stopCamera();
    setBadge(elStatusQr, 'warn', '掃描中');
    resultQr.className = 'result';

    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: false
      });

      video.srcObject = mediaStream;
      video.setAttribute('playsinline', '');
      video.setAttribute('webkit-playsinline', '');
      video.muted = true;
      await video.play();

      videoWrap.classList.add('active');
      btnScanStart.style.display = 'none';
      btnScanStop.style.display = 'block';
      isScanning = true;
      scanLoop();
    } catch (err) {
      stopCamera();
      setBadge(elStatusQr, 'bad', '失敗');
      const name = err && err.name ? err.name : '';
      let hint = '請確認已允許網站使用相機權限，並重新點擊按鈕。';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        hint = '相機權限被拒絕。請到手機設定開啟瀏覽器或主畫面 App 的相機權限後再試一次。';
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        hint = '找不到可用的後鏡頭。';
      }
      showResult(resultQr, 'bad', '✕ 無法啟動相機', [
        { text: hint },
        { text: '錯誤類型：' + (name || '未知錯誤'), mono: true }
      ]);
    }
  }

  btnScanStart.addEventListener('click', startCamera);
  btnScanStop.addEventListener('click', function () {
    stopCamera();
    if (elStatusQr.textContent === '掃描中') {
      setBadge(elStatusQr, 'warn', '已停止');
    }
  });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden && isScanning) {
      stopCamera();
    }
  });
  window.addEventListener('pagehide', stopCamera);

  // ===== 測試 2：取得定位（絕不顯示、記錄或保存經緯度） =====
  btnGeo.addEventListener('click', function () {
    if (!('geolocation' in navigator)) {
      setBadge(elStatusGeo, 'bad', '失敗');
      showResult(resultGeo, 'bad', '✕ 此裝置不支援定位功能', [
        { text: '請改用支援定位的手機瀏覽器測試。' }
      ]);
      return;
    }

    btnGeo.disabled = true;
    btnGeo.textContent = '定位中（最多等待 15 秒）…';
    setBadge(elStatusGeo, 'warn', '定位中');
    resultGeo.className = 'result';

    const startTime = Date.now();
    navigator.geolocation.getCurrentPosition(
      function (pos) {
        const elapsedMs = Date.now() - startTime;
        // 僅確認有取得數值座標與誤差，不讀取保存或印出經緯度
        const hasCoords =
          pos &&
          pos.coords &&
          typeof pos.coords.latitude === 'number' &&
          typeof pos.coords.longitude === 'number';
        const accuracy =
          pos && pos.coords && typeof pos.coords.accuracy === 'number'
            ? Math.round(pos.coords.accuracy)
            : null;

        btnGeo.disabled = false;
        btnGeo.textContent = '重新測試取得定位';

        if (!hasCoords || accuracy === null) {
          setBadge(elStatusGeo, 'bad', '失敗');
          showResult(resultGeo, 'bad', '✕ 無法讀取定位結果', [
            { text: '請移到窗邊或室外再試一次。' }
          ]);
          return;
        }

        const withinThreshold = accuracy <= 100;
        setBadge(elStatusGeo, 'ok', '通過');
        showResult(resultGeo, 'ok', '✓ 成功取得定位', [
          { text: '定位誤差：約 ' + accuracy + ' 公尺（耗時 ' + elapsedMs + ' 毫秒）' },
          {
            text: withinThreshold
              ? '誤差符合正式系統門檻（≤ 100 公尺）。'
              : '提示：目前誤差大於 100 公尺（室內常見），走到窗邊或室外通常會更準確。'
          },
          { text: '依隱私規範，經緯度未顯示、未記錄、未保存。' }
        ]);
      },
      function (err) {
        btnGeo.disabled = false;
        btnGeo.textContent = '重新測試取得定位';
        setBadge(elStatusGeo, 'bad', '失敗');

        let title = '✕ 無法取得定位';
        let hint = '請走到窗邊或室外再試一次。';
        const code = err && typeof err.code === 'number' ? err.code : 0;

        if (code === 1) {
          title = '✕ 未允許定位權限';
          hint = '請到手機「設定」開啟定位服務，並允許 Safari／Chrome 使用位置資訊。';
        } else if (code === 2) {
          title = '✕ 目前無法取得位置資訊';
          hint = '請確認手機的「定位服務」已開啟，並走到窗邊再試一次。';
        } else if (code === 3) {
          title = '✕ 定位逾時（超過 15 秒）';
          hint = '室內 GPS 訊號可能較弱，請走到窗邊或室外再試一次。';
        }

        showResult(resultGeo, 'bad', title, [
          { text: hint },
          { text: '錯誤代碼：' + code, mono: true }
        ]);
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0
      }
    );
  });

  // ===== 測試 3：呼叫 Apps Script doPost =====
  btnApi.addEventListener('click', async function () {
    const url = inputApiUrl.value.trim();
    if (!url) {
      setBadge(elStatusApi, 'bad', '未填網址');
      showResult(resultApi, 'bad', '✕ 請先貼上 Apps Script 網址', [
        { text: '請依照 SETUP.md 步驟部署 Apps Script，並將以 /exec 結尾的網址貼到上方欄位。' }
      ]);
      return;
    }

    if (!url.startsWith('https://')) {
      setBadge(elStatusApi, 'bad', '網址錯誤');
      showResult(resultApi, 'bad', '✕ 網址必須以 https:// 開頭', [
        { text: '請確認貼上的是完整的網頁應用程式網址。' }
      ]);
      return;
    }

    try {
      window.localStorage.setItem(STORAGE_KEY_API_URL, url);
    } catch (_) {
      // 忽略瀏覽器儲存限制
    }

    btnApi.disabled = true;
    btnApi.textContent = '連線測試中…';
    setBadge(elStatusApi, 'warn', '連線中');
    resultApi.className = 'result';

    const startTime = Date.now();
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8'
        },
        body: JSON.stringify({ action: 'ping' }),
        redirect: 'follow'
      });

      const elapsedMs = Date.now() - startTime;
      if (!response.ok) {
        throw new Error('HTTP 狀態碼 ' + response.status);
      }

      const text = await response.text();
      let data = null;
      try {
        data = JSON.parse(text);
      } catch (_) {
        throw new Error('回應不是 JSON 格式（請確認部署時「誰可以存取」已設為「任何人」，且網址以 /exec 結尾）');
      }

      if (data && data.ok === true) {
        setBadge(elStatusApi, 'ok', '通過');
        showResult(resultApi, 'ok', '✓ 成功呼叫 Apps Script 並收到回應', [
          { text: '伺服器訊息：' + (data.message || '連線成功') },
          { text: '伺服器時間：' + (data.serverTime || '未提供'), mono: true },
          { text: '往返耗時：' + elapsedMs + ' 毫秒' }
        ]);
      } else {
        setBadge(elStatusApi, 'bad', '失敗');
        showResult(resultApi, 'bad', '✕ 伺服器回傳錯誤', [
          { text: (data && data.message) || '伺服器未回傳預期結果。' }
        ]);
      }
    } catch (err) {
      setBadge(elStatusApi, 'bad', '失敗');
      const msg = err && err.message ? err.message : '網路連線失敗或跨網域存取被阻擋';
      showResult(resultApi, 'bad', '✕ 無法連接 Apps Script', [
        { text: '請確認網路正常，並檢查 Apps Script 部署設定：「執行身分＝我」、「誰可以存取＝任何人」。' },
        { text: '錯誤細節：' + msg, mono: true }
      ]);
    } finally {
      btnApi.disabled = false;
      btnApi.textContent = '重新測試呼叫 Apps Script';
    }
  });

  initEnvironment();
})();

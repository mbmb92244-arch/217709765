import { createPlayIconPng, createZipBuffer } from './zipBuilder.js';

export function buildExtensionZip(serverUrl: string): Buffer {
  const cleanUrl = serverUrl.replace(/\/+$/, '');

  const manifest = {
    manifest_version: 3,
    name: 'YouTube האישי - נגן והורדה דרך השרת',
    version: '1.2.0',
    description:
      'ניגון סרטוני יוטיוב ישירות בתוך דפי יוטיוב ותוצאות חיפוש גוגל, פתיחת דפי חסימה, והורדת MP4 / MP3 דרך השרת המרוחק.',
    permissions: ['storage', 'tabs', 'webNavigation'],
    host_permissions: ['<all_urls>'],
    icons: {
      '16': 'icons/icon16.png',
      '48': 'icons/icon48.png',
      '128': 'icons/icon128.png',
    },
    action: {
      default_popup: 'popup.html',
      default_title: 'YouTube האישי',
    },
    background: {
      service_worker: 'background.js',
    },
    content_scripts: [
      {
        matches: ['<all_urls>'],
        js: ['config.js', 'content.js'],
        run_at: 'document_idle',
      },
    ],
  };

  const configJs = `globalThis.MYTUBE_DEFAULT_CONFIG = {
  serverUrl: ${JSON.stringify(cleanUrl)},
  autoInjectButtons: true,
  autoOpenOnBlock: true,
  showBlockBanner: true
};
`;

  const backgroundJs = `importScripts('config.js');

const XOR_BYTE = 0x5a;
const activePortAborts = new Map();

function uint8ToBase64(bytes) {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    binary += String.fromCharCode.apply(null, slice);
  }
  return btoa(binary);
}

function unmaskInPlace(arr) {
  for (let i = 0; i < arr.length; i++) {
    arr[i] = arr[i] ^ XOR_BYTE;
  }
  return arr;
}

async function getSettings() {
  const stored = await chrome.storage.local.get([
    'serverUrl',
    'autoInjectButtons',
    'autoOpenOnBlock',
    'showBlockBanner',
  ]);
  const def = globalThis.MYTUBE_DEFAULT_CONFIG;
  return {
    serverUrl: (stored.serverUrl || def.serverUrl || '').replace(/\\/+$/, ''),
    autoInjectButtons:
      stored.autoInjectButtons !== undefined ? stored.autoInjectButtons : def.autoInjectButtons,
    autoOpenOnBlock:
      stored.autoOpenOnBlock !== undefined ? stored.autoOpenOnBlock : def.autoOpenOnBlock,
    showBlockBanner:
      stored.showBlockBanner !== undefined ? stored.showBlockBanner : def.showBlockBanner,
  };
}

function extractVideoId(rawStr) {
  if (!rawStr) return null;
  let text = String(rawStr).trim();
  for (let i = 0; i < 3; i++) {
    try {
      const dec = decodeURIComponent(text);
      if (dec === text) break;
      text = dec;
    } catch {
      break;
    }
  }
  if (/^[a-zA-Z0-9_-]{11}$/.test(text)) return text;
  const patterns = [
    /(?:youtu\\.be\\/|youtube\\.com\\/(?:embed\\/|v\\/|watch\\?v=|watch\\?.+&v=|shorts\\/|live\\/))([a-zA-Z0-9_-]{11})/i,
    /[?&](?:v|video_id)=([a-zA-Z0-9_-]{11})/i,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m && m[1]) return m[1];
  }
  return null;
}

function looksLikeBlockUrl(rawUrl) {
  if (!rawUrl) return false;
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    if (host.includes('youtube.com') || host.includes('youtu.be') || host.includes('google.')) {
      return false;
    }
    const lower = rawUrl.toLowerCase();
    const isFilterHost =
      host.includes('safepage') ||
      host.includes('etrog') ||
      host.includes('netspark') ||
      host.includes('rimon') ||
      host.includes('netfree') ||
      lower.includes('block') ||
      lower.includes('filter');
    const hasYtParam = lower.includes('youtube.com') || lower.includes('youtu.be');
    return Boolean(isFilterHost && extractVideoId(rawUrl)) || hasYtParam;
  } catch {
    return false;
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get(['serverUrl']);
  if (!existing.serverUrl && globalThis.MYTUBE_DEFAULT_CONFIG?.serverUrl) {
    await chrome.storage.local.set(globalThis.MYTUBE_DEFAULT_CONFIG);
  }
});

chrome.webNavigation.onCommitted.addListener(async (details) => {
  if (details.frameId !== 0) return;
  if (!looksLikeBlockUrl(details.url)) return;
  const videoId = extractVideoId(details.url);
  if (!videoId) return;

  const settings = await getSettings();
  if (!settings.autoOpenOnBlock && !settings.showBlockBanner) return;

  setTimeout(() => {
    chrome.tabs
      .sendMessage(details.tabId, {
        type: 'BLOCK_PAGE_DETECTED',
        videoId,
        autoOpen: Boolean(settings.autoOpenOnBlock),
      })
      .catch(() => {});
  }, 550);
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  if (msg.type === 'GET_SETTINGS') {
    getSettings().then(sendResponse);
    return true;
  }

  if (msg.type === 'SAVE_SETTINGS') {
    const clean = {
      ...(msg.settings || {}),
    };
    if (typeof clean.serverUrl === 'string') {
      clean.serverUrl = clean.serverUrl.trim().replace(/\\/+$/, '');
    }
    chrome.storage.local.set(clean).then(() => getSettings().then(sendResponse));
    return true;
  }

  if (msg.type === 'PING_SERVER') {
    (async () => {
      try {
        const s = await getSettings();
        const target = (msg.serverUrl || s.serverUrl || '').replace(/\\/+$/, '');
        if (!target) {
          sendResponse({ ok: false, error: 'חסרה כתובת שרת' });
          return;
        }
        const res = await fetch(target + '/api/ext/ping', {
          signal: AbortSignal.timeout(8000),
        });
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (res.status === 404) {
          sendResponse({
            ok: false,
            error: 'כתובת השרת החזירה 404 — ודא שפרסת את השרת (למשל ב-Render) והכתובת נכונה.',
          });
          return;
        }
        if (!ct.includes('application/json')) {
          sendResponse({
            ok: false,
            error: 'כתובת זו חסומה בהתחברות (ais-dev). יש להזין את כתובת השרת שלך ב-Render.',
          });
          return;
        }
        const data = await res.json();
        sendResponse({ ok: Boolean(res.ok && data.ok), data });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || 'לא ניתן להתחבר לשרת' });
      }
    })();
    return true;
  }

  if (msg.type === 'FETCH_META') {
    (async () => {
      try {
        const s = await getSettings();
        const res = await fetch(s.serverUrl + '/api/watch-meta', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ videoId: msg.videoId }),
          signal: AbortSignal.timeout(8000),
        });
        const data = await res.json();
        sendResponse({ ok: res.ok, meta: data });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message });
      }
    })();
    return true;
  }

  return false;
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'media-stream') return;

  const ctrl = new AbortController();
  activePortAborts.set(port, ctrl);

  port.onDisconnect.addListener(() => {
    ctrl.abort();
    activePortAborts.delete(port);
  });

  port.onMessage.addListener(async (msg) => {
    if (!msg || msg.action !== 'start') return;
    const { videoId, mode } = msg;

    try {
      const settings = await getSettings();
      if (!settings.serverUrl) {
        port.postMessage({ type: 'error', message: 'יש להגדיר כתובת שרת בהגדרות התוסף' });
        return;
      }

      port.postMessage({
        type: 'status',
        text:
          mode === 'mp3'
            ? 'מכין וממיר קובץ MP3 בשרת...'
            : mode === 'a'
              ? 'מתחבר לזרם השמע בשרת...'
              : 'מתחבר לזרם הווידאו בשרת...',
      });

      const openRes = await fetch(settings.serverUrl + '/api/x/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoId, mode: mode || 'v' }),
        signal: ctrl.signal,
      });

      const openCt = (openRes.headers.get('content-type') || '').toLowerCase();
      if (openRes.status === 404) {
        throw new Error('השרת החזיר 404 — ודא שפרסת את השרת (למשל ב-Render)');
      }
      if (!openCt.includes('application/json')) {
        throw new Error('כתובת השרת דורשת התחברות (ais-dev). הזן את כתובת Render בהגדרות התוסף.');
      }

      const openData = await openRes.json().catch(() => ({}));
      if (!openRes.ok || !openData.sid) {
        throw new Error(openData.error || 'שגיאה בפתיחת הזרם מהשרת');
      }

      port.postMessage({
        type: 'status',
        text: mode === 'mp3' ? 'מוריד ומפענח MP3...' : 'מקבל נתונים מהשרת המרוחק...',
      });

      const streamRes = await fetch(settings.serverUrl + '/api/x/s/' + openData.sid, {
        signal: ctrl.signal,
      });
      if (!streamRes.ok || !streamRes.body) {
        let errTxt = 'הזרם אינו זמין כרגע מהשרת';
        try {
          const ej = await streamRes.json();
          if (ej && ej.error) errTxt = ej.error;
        } catch {}
        throw new Error(errTxt);
      }

      const reader = streamRes.body.getReader();
      let totalBytes = 0;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value && value.length > 0) {
          unmaskInPlace(value);
          totalBytes += value.length;
          port.postMessage({
            type: 'chunk',
            b64: uint8ToBase64(value),
            totalBytes,
          });
        }
      }

      if (totalBytes < 8000) {
        throw new Error('לא התקבלו נתוני מדיה תקינים מהשרת');
      }

      port.postMessage({ type: 'end', totalBytes });
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      try {
        port.postMessage({
          type: 'error',
          message: (err && err.message) || 'תקלה בהזרמת המדיה מהשרת',
        });
      } catch {
        // port already closed
      }
    }
  });
});
`;

  const contentJs = `(function () {
  if (window.__MYTUBE_EXT_LOADED__) return;
  window.__MYTUBE_EXT_LOADED__ = true;

  let settings = Object.assign({}, globalThis.MYTUBE_DEFAULT_CONFIG || {});
  let overlayHost = null;
  let activePort = null;
  let currentUrl = location.href;

  function loadSettings() {
    return new Promise((resolve) => {
      chrome.runtime.sendMessage({ type: 'GET_SETTINGS' }, (res) => {
        if (res) settings = res;
        resolve(settings);
      });
    });
  }

  function extractVideoId(rawStr) {
    if (!rawStr) return null;
    let text = String(rawStr).trim();
    for (let i = 0; i < 3; i++) {
      try {
        const dec = decodeURIComponent(text);
        if (dec === text) break;
        text = dec;
      } catch {
        break;
      }
    }
    if (/^[a-zA-Z0-9_-]{11}$/.test(text)) return text;
    const patterns = [
      /(?:youtu\\.be\\/|youtube\\.com\\/(?:embed\\/|v\\/|watch\\?v=|watch\\?.+&v=|shorts\\/|live\\/))([a-zA-Z0-9_-]{11})/i,
      /[?&](?:v|video_id)=([a-zA-Z0-9_-]{11})/i,
    ];
    for (const p of patterns) {
      const m = text.match(p);
      if (m && m[1]) return m[1];
    }
    return null;
  }

  function base64ToUint8(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  function formatMb(bytes) {
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function isYouTubeHost() {
    return /(^|\\.)youtube\\.com$/i.test(location.hostname);
  }

  function isGoogleHost() {
    return /(^|\\.)google\\.[a-z.]+$/i.test(location.hostname);
  }

  function detectBlockPageVideoId() {
    if (isYouTubeHost() || isGoogleHost()) return null;
    const urlVid = extractVideoId(location.href);
    const host = location.hostname.toLowerCase();
    const isFilterDomain =
      host.includes('safepage') ||
      host.includes('etrog') ||
      host.includes('netspark') ||
      host.includes('rimon') ||
      host.includes('netfree') ||
      location.href.toLowerCase().includes('block');

    if (urlVid && (isFilterDomain || location.href.toLowerCase().includes('youtube'))) {
      return urlVid;
    }

    if (isFilterDomain && document.body) {
      const txt = document.body.innerText || '';
      const vMatch = extractVideoId(txt);
      if (vMatch) return vMatch;
    }
    return null;
  }

  function triggerDownload(videoId, mode, titleHint, onProgress, onDone, onError) {
    const port = chrome.runtime.connect({ name: 'media-stream' });
    const chunks = [];
    let closed = false;

    port.onMessage.addListener((msg) => {
      if (closed) return;
      if (msg.type === 'status') {
        onProgress && onProgress(msg.text);
      } else if (msg.type === 'chunk') {
        const bytes = base64ToUint8(msg.b64);
        chunks.push(bytes);
        onProgress && onProgress('מוריד קובץ... ' + formatMb(msg.totalBytes));
      } else if (msg.type === 'end') {
        closed = true;
        port.disconnect();
        const ext = mode === 'mp3' ? 'mp3' : mode === 'a' ? 'm4a' : 'mp4';
        const mime =
          mode === 'mp3' ? 'audio/mpeg' : mode === 'a' ? 'audio/mp4' : 'video/mp4';
        const blob = new Blob(chunks, { type: mime });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        const safeName =
          String(titleHint || videoId)
            .replace(/[\\\\/*?:"<>|]/g, '')
            .trim() || videoId;
        a.href = url;
        a.download = safeName + '.' + ext;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        onDone && onDone();
      } else if (msg.type === 'error') {
        closed = true;
        port.disconnect();
        onError && onError(msg.message || 'שגיאה בהורדה');
      }
    });

    port.postMessage({ action: 'start', videoId, mode });
    return () => {
      closed = true;
      try {
        port.disconnect();
      } catch {}
    };
  }

  function closePlayerOverlay() {
    if (activePort) {
      try {
        activePort.disconnect();
      } catch {}
      activePort = null;
    }
    if (overlayHost) {
      overlayHost.remove();
      overlayHost = null;
    }
  }

  function openPlayerOverlay(videoId, initialTitle, initialMode) {
    closePlayerOverlay();

    // Pause native YouTube player if playing
    document.querySelectorAll('video').forEach((v) => {
      try {
        v.pause();
      } catch {}
    });

    let currentMode = initialMode === 'a' ? 'a' : 'v';
    let currentTitle = initialTitle || 'סרטון (' + videoId + ')';
    let objectUrl = null;
    let downloadBusy = false;

    overlayHost = document.createElement('div');
    overlayHost.id = 'mytube-shadow-player-host';
    overlayHost.style.cssText =
      'position:fixed;inset:0;z-index:2147483647;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;';
    const shadow = overlayHost.attachShadow({ mode: 'open' });

    shadow.innerHTML = \`
      <style>
        * { box-sizing: border-box; }
        .backdrop {
          position: fixed;
          inset: 0;
          background: rgba(8, 8, 10, 0.88);
          backdrop-filter: blur(8px);
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 16px;
          direction: rtl;
          color: #f5f5f5;
        }
        .modal {
          width: 100%;
          max-width: 920px;
          background: #141414;
          border: 1px solid #27272a;
          border-radius: 16px;
          overflow: hidden;
          box-shadow: 0 24px 64px rgba(0,0,0,0.65);
        }
        .header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 12px 16px;
          border-bottom: 1px solid #27272a;
          background: #18181b;
        }
        .title-wrap {
          min-width: 0;
          flex: 1;
        }
        .title {
          font-size: 15px;
          font-weight: 700;
          color: #fff;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .sub {
          font-size: 12px;
          color: #a1a1aa;
          margin-top: 2px;
        }
        .close-btn {
          background: #27272a;
          color: #e4e4e7;
          border: 0;
          width: 34px;
          height: 34px;
          border-radius: 10px;
          cursor: pointer;
          font-size: 16px;
          font-weight: 700;
          flex-shrink: 0;
        }
        .close-btn:hover { background: #3f3f46; color: #fff; }
        .toolbar {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          padding: 10px 16px;
          background: #101012;
          border-bottom: 1px solid #27272a;
        }
        .btn-group {
          display: flex;
          flex-wrap: wrap;
          gap: 6px;
        }
        .btn {
          border: 1px solid #27272a;
          background: #222226;
          color: #e4e4e7;
          padding: 7px 12px;
          border-radius: 8px;
          font-size: 12px;
          font-weight: 600;
          cursor: pointer;
          white-space: nowrap;
        }
        .btn:hover:not(:disabled) { background: #2e2e34; color: #fff; }
        .btn:disabled { opacity: 0.55; cursor: not-allowed; }
        .btn.active {
          background: #dc2626;
          border-color: #dc2626;
          color: #fff;
        }
        .btn.dl {
          background: #1f2937;
          border-color: #374151;
          color: #f9fafb;
        }
        .stage {
          position: relative;
          width: 100%;
          aspect-ratio: 16 / 9;
          background: #000;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        video {
          width: 100%;
          height: 100%;
          object-fit: contain;
          background: #000;
        }
        .audio-wrap {
          display: none;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 14px;
          width: 100%;
          padding: 24px;
        }
        .audio-wrap.show { display: flex; }
        audio { width: 100%; max-width: 460px; }
        .status-layer {
          position: absolute;
          inset: 0;
          background: rgba(12, 12, 14, 0.92);
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 12px;
          padding: 20px;
          text-align: center;
        }
        .status-layer.hidden { display: none; }
        .spinner {
          width: 34px;
          height: 34px;
          border: 3px solid #27272a;
          border-top-color: #dc2626;
          border-radius: 50%;
          animation: spin 0.8s linear infinite;
        }
        @keyframes spin { to { transform: rotate(360deg); } }
        .status-msg { font-size: 14px; font-weight: 700; color: #fff; }
        .status-sub { font-size: 12px; color: #a1a1aa; }
        .retry-btn {
          display: none;
          background: #dc2626;
          color: #fff;
          border: 0;
          padding: 8px 16px;
          border-radius: 8px;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
        }
        .retry-btn.show { display: inline-block; }
        .dl-toast {
          font-size: 12px;
          color: #d4d4d8;
          padding: 0 6px;
        }
      </style>
      <div class="backdrop">
        <div class="modal">
          <div class="header">
            <div class="title-wrap">
              <div class="title" id="mt-title"></div>
              <div class="sub" id="mt-author">הזרמה מוצפנת דרך השרת המרוחק</div>
            </div>
            <button class="close-btn" id="mt-close" title="סגור">✕</button>
          </div>
          <div class="toolbar">
            <div class="btn-group">
              <button class="btn active" id="mt-mode-v">וידאו ישיר</button>
              <button class="btn" id="mt-mode-a">שמע בלבד</button>
            </div>
            <div class="btn-group">
              <span class="dl-toast" id="mt-dl-status"></span>
              <button class="btn dl" id="mt-dl-mp4">הורד MP4</button>
              <button class="btn dl" id="mt-dl-mp3">הורד MP3</button>
            </div>
          </div>
          <div class="stage">
            <video id="mt-video" controls playsinline autoplay></video>
            <div class="audio-wrap" id="mt-audio-wrap">
              <audio id="mt-audio" controls autoplay></audio>
            </div>
            <div class="status-layer" id="mt-status-layer">
              <div class="spinner" id="mt-spinner"></div>
              <div class="status-msg" id="mt-status-msg">מתחבר לשרת...</div>
              <div class="status-sub" id="mt-status-sub">הניגון יתחיל אוטומטית מיד עם הגעת הנתונים</div>
              <button class="retry-btn" id="mt-retry">נסה שרת חלופי</button>
            </div>
          </div>
        </div>
      </div>
    \`;

    document.documentElement.appendChild(overlayHost);

    const titleEl = shadow.getElementById('mt-title');
    const authorEl = shadow.getElementById('mt-author');
    const closeBtn = shadow.getElementById('mt-close');
    const backdropEl = shadow.querySelector('.backdrop');
    const btnModeV = shadow.getElementById('mt-mode-v');
    const btnModeA = shadow.getElementById('mt-mode-a');
    const btnDlMp4 = shadow.getElementById('mt-dl-mp4');
    const btnDlMp3 = shadow.getElementById('mt-dl-mp3');
    const dlStatusEl = shadow.getElementById('mt-dl-status');
    const videoEl = shadow.getElementById('mt-video');
    const audioWrapEl = shadow.getElementById('mt-audio-wrap');
    const audioEl = shadow.getElementById('mt-audio');
    const statusLayer = shadow.getElementById('mt-status-layer');
    const spinnerEl = shadow.getElementById('mt-spinner');
    const statusMsgEl = shadow.getElementById('mt-status-msg');
    const statusSubEl = shadow.getElementById('mt-status-sub');
    const retryBtn = shadow.getElementById('mt-retry');

    titleEl.textContent = currentTitle;

    // Fetch clean metadata from server in background
    chrome.runtime.sendMessage({ type: 'FETCH_META', videoId }, (res) => {
      if (res && res.ok && res.meta) {
        if (res.meta.title) {
          currentTitle = res.meta.title;
          titleEl.textContent = currentTitle;
        }
        if (res.meta.authorName) {
          authorEl.textContent = res.meta.authorName + ' · שידור דרך השרת המרוחק';
        }
      }
    });

    function cleanupMedia() {
      if (activePort) {
        try {
          activePort.disconnect();
        } catch {}
        activePort = null;
      }
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      }
      videoEl.pause();
      videoEl.removeAttribute('src');
      videoEl.load();
      audioEl.pause();
      audioEl.removeAttribute('src');
      audioEl.load();
    }

    function startPlayback(mode) {
      cleanupMedia();
      currentMode = mode;
      btnModeV.classList.toggle('active', mode === 'v');
      btnModeA.classList.toggle('active', mode === 'a');
      videoEl.style.display = mode === 'v' ? 'block' : 'none';
      audioWrapEl.classList.toggle('show', mode === 'a');

      statusLayer.classList.remove('hidden');
      spinnerEl.style.display = 'block';
      retryBtn.classList.remove('show');
      statusMsgEl.textContent = 'מתחבר לשרת ההזרמה...';
      statusSubEl.textContent = 'הניגון יתחיל אוטומטית עם הגעת הנתונים הראשונים';

      const mediaEl = mode === 'a' ? audioEl : videoEl;
      const mimeList =
        mode === 'a'
          ? ['audio/mp4; codecs="mp4a.40.2"']
          : [
              'video/mp4; codecs="avc1.42E01E, mp4a.40.2"',
              'video/mp4; codecs="avc1.64001F, mp4a.40.2"',
              'video/mp4',
            ];
      const supportedMime =
        typeof MediaSource !== 'undefined'
          ? mimeList.find((m) => MediaSource.isTypeSupported(m))
          : null;

      const port = chrome.runtime.connect({ name: 'media-stream' });
      activePort = port;

      let ms = null;
      let sb = null;
      const queue = [];
      const rawFallbackChunks = [];
      let streamEnded = false;
      let readyMarked = false;
      let totalBytes = 0;

      function maybeEnd() {
        if (ms && sb && streamEnded && queue.length === 0 && !sb.updating && ms.readyState === 'open') {
          try {
            ms.endOfStream();
          } catch {}
        }
      }

      function pump() {
        if (!sb || sb.updating || queue.length === 0 || !ms || ms.readyState !== 'open') {
          maybeEnd();
          return;
        }
        const next = queue[0];
        try {
          sb.appendBuffer(next);
          queue.shift();
        } catch (err) {
          if (err && err.name === 'QuotaExceededError' && mediaEl.currentTime > 30) {
            try {
              sb.remove(0, mediaEl.currentTime - 25);
            } catch {
              queue.shift();
            }
          } else {
            queue.shift();
          }
        }
      }

      if (supportedMime) {
        ms = new MediaSource();
        objectUrl = URL.createObjectURL(ms);
        mediaEl.src = objectUrl;
        ms.addEventListener(
          'sourceopen',
          () => {
            try {
              sb = ms.addSourceBuffer(supportedMime);
              sb.addEventListener('updateend', () => {
                if (!readyMarked && totalBytes >= 28000) {
                  readyMarked = true;
                  statusLayer.classList.add('hidden');
                  mediaEl.play().catch(() => {});
                }
                pump();
              });
              pump();
            } catch {
              sb = null;
            }
          },
          { once: true }
        );
      }

      port.onMessage.addListener((msg) => {
        if (activePort !== port) return;
        if (msg.type === 'status') {
          statusMsgEl.textContent = msg.text || 'טוען...';
        } else if (msg.type === 'chunk') {
          const arr = base64ToUint8(msg.b64);
          totalBytes = msg.totalBytes || totalBytes + arr.length;
          if (supportedMime) {
            queue.push(arr);
            pump();
          } else {
            rawFallbackChunks.push(arr);
          }
        } else if (msg.type === 'end') {
          streamEnded = true;
          if (!supportedMime) {
            const blob = new Blob(rawFallbackChunks, {
              type: mode === 'a' ? 'audio/mp4' : 'video/mp4',
            });
            objectUrl = URL.createObjectURL(blob);
            mediaEl.src = objectUrl;
            statusLayer.classList.add('hidden');
            mediaEl.play().catch(() => {});
          } else {
            maybeEnd();
            if (!readyMarked) {
              readyMarked = true;
              statusLayer.classList.add('hidden');
              mediaEl.play().catch(() => {});
            }
          }
        } else if (msg.type === 'error') {
          spinnerEl.style.display = 'none';
          statusMsgEl.textContent = 'לא ניתן לטעון את הזרם כרגע';
          statusSubEl.textContent = msg.message || 'נסה שרת חלופי';
          retryBtn.classList.add('show');
        }
      });

      port.postMessage({ action: 'start', videoId, mode });
    }

    function startFileDownload(dlMode) {
      if (downloadBusy) return;
      downloadBusy = true;
      btnDlMp4.disabled = true;
      btnDlMp3.disabled = true;
      dlStatusEl.textContent = dlMode === 'mp3' ? 'ממיר ל-MP3...' : 'מכין MP4...';
      triggerDownload(
        videoId,
        dlMode,
        currentTitle,
        (txt) => {
          dlStatusEl.textContent = txt;
        },
        () => {
          downloadBusy = false;
          btnDlMp4.disabled = false;
          btnDlMp3.disabled = false;
          dlStatusEl.textContent = 'ההורדה הושלמה!';
          setTimeout(() => {
            if (!downloadBusy) dlStatusEl.textContent = '';
          }, 3000);
        },
        (err) => {
          downloadBusy = false;
          btnDlMp4.disabled = false;
          btnDlMp3.disabled = false;
          dlStatusEl.textContent = err || 'שגיאה בהורדה';
        }
      );
    }

    closeBtn.addEventListener('click', () => {
      cleanupMedia();
      closePlayerOverlay();
    });
    backdropEl.addEventListener('click', (e) => {
      if (e.target === backdropEl) {
        cleanupMedia();
        closePlayerOverlay();
      }
    });
    btnModeV.addEventListener('click', () => startPlayback('v'));
    btnModeA.addEventListener('click', () => startPlayback('a'));
    retryBtn.addEventListener('click', () => startPlayback(currentMode));
    btnDlMp4.addEventListener('click', () => startFileDownload('v'));
    btnDlMp3.addEventListener('click', () => startFileDownload('mp3'));

    startPlayback(currentMode);
  }

  function showBlockBanner(videoId) {
    const existing = document.getElementById('mytube-block-banner-host');
    if (existing) existing.remove();

    const host = document.createElement('div');
    host.id = 'mytube-block-banner-host';
    host.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483646;';
    const sh = host.attachShadow({ mode: 'open' });
    sh.innerHTML = \`
      <style>
        .bar {
          direction: rtl;
          background: #141414;
          border-bottom: 1px solid #27272a;
          color: #f4f4f5;
          padding: 10px 16px;
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          font-family: system-ui, -apple-system, sans-serif;
          box-shadow: 0 8px 24px rgba(0,0,0,0.45);
        }
        .lbl { font-size: 13px; font-weight: 700; }
        .actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
        .btn {
          border: 1px solid #27272a;
          background: #27272a;
          color: #fff;
          padding: 6px 12px;
          border-radius: 8px;
          font-size: 12px;
          font-weight: 700;
          cursor: pointer;
        }
        .btn.primary { background: #dc2626; border-color: #dc2626; }
        .stat { font-size: 12px; color: #a1a1aa; }
      </style>
      <div class="bar">
        <div class="lbl">זוהה סרטון YouTube חסום בדף זה — ניתן לצפות או להוריד ישירות דרך השרת</div>
        <div class="actions">
          <span class="stat" id="mt-b-stat"></span>
          <button class="btn primary" id="mt-b-play">נגן כאן עכשיו</button>
          <button class="btn" id="mt-b-mp4">הורד MP4</button>
          <button class="btn" id="mt-b-mp3">הורד MP3</button>
          <button class="btn" id="mt-b-close">✕</button>
        </div>
      </div>
    \`;
    document.documentElement.appendChild(host);

    const statEl = sh.getElementById('mt-b-stat');
    sh.getElementById('mt-b-play').addEventListener('click', () => {
      openPlayerOverlay(videoId, '', 'v');
    });
    sh.getElementById('mt-b-mp4').addEventListener('click', () => {
      statEl.textContent = 'מכין MP4...';
      triggerDownload(videoId, 'v', '', (t) => (statEl.textContent = t), () => (statEl.textContent = 'ירד!'), (e) => (statEl.textContent = e));
    });
    sh.getElementById('mt-b-mp3').addEventListener('click', () => {
      statEl.textContent = 'מכין MP3...';
      triggerDownload(videoId, 'mp3', '', (t) => (statEl.textContent = t), () => (statEl.textContent = 'ירד!'), (e) => (statEl.textContent = e));
    });
    sh.getElementById('mt-b-close').addEventListener('click', () => host.remove());
  }

  function injectYouTubeWatchBar() {
    if (!isYouTubeHost() || !settings.autoInjectButtons) return;
    const vid = extractVideoId(location.href);
    if (!vid) {
      const old = document.getElementById('mytube-yt-watch-bar');
      if (old) old.remove();
      return;
    }

    const existing = document.getElementById('mytube-yt-watch-bar');
    if (existing && existing.dataset.vid === vid) return;
    if (existing) existing.remove();

    const anchor =
      document.querySelector('#below #title') ||
      document.querySelector('ytd-watch-metadata #title') ||
      document.querySelector('#player');
    if (!anchor || !anchor.parentElement) return;

    const bar = document.createElement('div');
    bar.id = 'mytube-yt-watch-bar';
    bar.dataset.vid = vid;
    bar.style.cssText =
      'direction:rtl;display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:10px 0;padding:8px 12px;background:#18181b;border:1px solid #27272a;border-radius:12px;font-family:system-ui,sans-serif;';

    const makeBtn = (label, primary) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.style.cssText = primary
        ? 'background:#dc2626;color:#fff;border:0;padding:7px 14px;border-radius:8px;font-size:12px;font-weight:700;cursor:pointer;'
        : 'background:#27272a;color:#f4f4f5;border:1px solid #3f3f46;padding:6px 12px;border-radius:8px;font-size:12px;font-weight:600;cursor:pointer;';
      return b;
    };

    const playBtn = makeBtn('נגן דרך השרת (עוקף חסימה)', true);
    const audioBtn = makeBtn('שמע בלבד', false);
    const mp4Btn = makeBtn('הורד MP4', false);
    const mp3Btn = makeBtn('הורד MP3', false);
    const stat = document.createElement('span');
    stat.style.cssText = 'font-size:12px;color:#a1a1aa;margin-right:auto;';

    const getTitle = () =>
      (document.querySelector('h1.ytd-watch-metadata')?.textContent || document.title || '').replace(
        / - YouTube$/i,
        ''
      ).trim();

    playBtn.addEventListener('click', () => openPlayerOverlay(vid, getTitle(), 'v'));
    audioBtn.addEventListener('click', () => openPlayerOverlay(vid, getTitle(), 'a'));
    mp4Btn.addEventListener('click', () => {
      stat.textContent = 'מכין הורדת MP4...';
      triggerDownload(vid, 'v', getTitle(), (t) => (stat.textContent = t), () => (stat.textContent = 'MP4 הורד בהצלחה'), (e) => (stat.textContent = e));
    });
    mp3Btn.addEventListener('click', () => {
      stat.textContent = 'מכין הורדת MP3...';
      triggerDownload(vid, 'mp3', getTitle(), (t) => (stat.textContent = t), () => (stat.textContent = 'MP3 הורד בהצלחה'), (e) => (stat.textContent = e));
    });

    bar.append(playBtn, audioBtn, mp4Btn, mp3Btn, stat);
    anchor.parentElement.insertBefore(bar, anchor.nextSibling);
  }

  function injectYouTubeThumbButtons() {
    if (!isYouTubeHost() || !settings.autoInjectButtons) return;
    const thumbs = document.querySelectorAll(
      'ytd-thumbnail a#thumbnail[href*="/watch"], ytd-thumbnail a#thumbnail[href*="/shorts/"], a.yt-lockup-view-model__content-image[href*="/watch"]'
    );
    thumbs.forEach((a) => {
      if (a.dataset.mytubeBound) return;
      const vid = extractVideoId(a.href);
      if (!vid) return;
      a.dataset.mytubeBound = '1';

      const container = a.closest('ytd-thumbnail') || a;
      if (getComputedStyle(container).position === 'static') {
        container.style.position = 'relative';
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = '▶ דרך השרת';
      btn.title = 'פתח והורד דרך השרת המרוחק';
      btn.style.cssText =
        'position:absolute;top:6px;right:6px;z-index:20;background:rgba(220,38,38,0.92);color:#fff;border:0;border-radius:6px;padding:4px 8px;font-size:11px;font-weight:700;cursor:pointer;direction:rtl;box-shadow:0 2px 8px rgba(0,0,0,0.45);';
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const card = a.closest('ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, yt-lockup-view-model');
        const titleNode = card ? card.querySelector('#video-title, h3') : null;
        openPlayerOverlay(vid, titleNode ? titleNode.textContent.trim() : '', 'v');
      });
      container.appendChild(btn);
    });
  }

  function injectGoogleSearchButtons() {
    if (!isGoogleHost() || !settings.autoInjectButtons) return;
    const links = document.querySelectorAll('a[href*="youtube.com"], a[href*="youtu.be"]');
    links.forEach((a) => {
      if (a.dataset.mytubeBound) return;
      const vid = extractVideoId(a.href);
      if (!vid) return;
      a.dataset.mytubeBound = '1';

      // Attach once per search result card block if possible
      const block = a.closest('.MjjYud, .g, .WlydOe, .PmEWq, .srp, div[data-hveid]') || a.parentElement;
      if (!block || block.querySelector('.mytube-google-actions[data-vid="' + vid + '"]')) return;

      const row = document.createElement('div');
      row.className = 'mytube-google-actions';
      row.dataset.vid = vid;
      row.style.cssText =
        'direction:rtl;display:inline-flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:6px;margin-bottom:4px;font-family:system-ui,sans-serif;';

      const mk = (txt, primary) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = txt;
        b.style.cssText = primary
          ? 'background:#dc2626;color:#fff;border:0;padding:4px 10px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;'
          : 'background:#18181b;color:#f4f4f5;border:1px solid #3f3f46;padding:4px 9px;border-radius:6px;font-size:11px;font-weight:600;cursor:pointer;';
        return b;
      };

      const titleTxt = (a.querySelector('h3')?.textContent || a.textContent || '').trim();
      const bPlay = mk('▶ נגן דרך השרת', true);
      const bMp4 = mk('MP4', false);
      const bMp3 = mk('MP3', false);
      const st = document.createElement('span');
      st.style.cssText = 'font-size:11px;color:#ef4444;';

      bPlay.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        openPlayerOverlay(vid, titleTxt, 'v');
      });
      bMp4.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        st.textContent = 'מוריד MP4...';
        triggerDownload(vid, 'v', titleTxt, (t) => (st.textContent = t), () => (st.textContent = 'ירד!'), (err) => (st.textContent = err));
      });
      bMp3.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        st.textContent = 'מכין MP3...';
        triggerDownload(vid, 'mp3', titleTxt, (t) => (st.textContent = t), () => (st.textContent = 'ירד!'), (err) => (st.textContent = err));
      });

      row.append(bPlay, bMp4, bMp3, st);
      a.parentElement.insertBefore(row, a.nextSibling);
    });
  }

  function scanPage() {
    if (isYouTubeHost()) {
      injectYouTubeWatchBar();
      injectYouTubeThumbButtons();
    } else if (isGoogleHost()) {
      injectGoogleSearchButtons();
    } else {
      const blockedVid = detectBlockPageVideoId();
      if (blockedVid) {
        if (settings.showBlockBanner) showBlockBanner(blockedVid);
        if (settings.autoOpenOnBlock && !overlayHost) {
          openPlayerOverlay(blockedVid, '', 'v');
        }
      }
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;
    if (msg.type === 'OPEN_PLAYER' && msg.videoId) {
      openPlayerOverlay(msg.videoId, msg.title || '', msg.mode || 'v');
      sendResponse({ ok: true });
    } else if (msg.type === 'DOWNLOAD_MEDIA' && msg.videoId) {
      triggerDownload(msg.videoId, msg.mode || 'v', msg.title || '');
      sendResponse({ ok: true });
    } else if (msg.type === 'BLOCK_PAGE_DETECTED' && msg.videoId) {
      showBlockBanner(msg.videoId);
      if (msg.autoOpen) openPlayerOverlay(msg.videoId, '', 'v');
    } else if (msg.type === 'GET_PAGE_VIDEO') {
      const vid = extractVideoId(location.href) || detectBlockPageVideoId();
      sendResponse({ videoId: vid, title: document.title });
    }
  });

  loadSettings().then(() => {
    scanPage();
    window.addEventListener('yt-navigate-finish', () => setTimeout(scanPage, 250));
    let timer = null;
    const obs = new MutationObserver(() => {
      if (location.href !== currentUrl) {
        currentUrl = location.href;
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(scanPage, 400);
    });
    if (document.body) {
      obs.observe(document.body, { childList: true, subtree: true });
    }
  });
})();
`;

  const popupHtml = `<!doctype html>
<html lang="he" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>YouTube האישי</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      width: 360px;
      background: #0f0f0f;
      color: #f4f4f5;
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 13px;
      padding: 14px;
    }
    .head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding-bottom: 10px;
      border-bottom: 1px solid #27272a;
      margin-bottom: 12px;
    }
    .brand { font-size: 15px; font-weight: 800; color: #fff; }
    .brand span { color: #ef4444; }
    .link-btn {
      background: transparent;
      border: 0;
      color: #a1a1aa;
      font-size: 12px;
      cursor: pointer;
      text-decoration: underline;
    }
    .link-btn:hover { color: #fff; }
    .card {
      background: #18181b;
      border: 1px solid #27272a;
      border-radius: 12px;
      padding: 12px;
      margin-bottom: 12px;
    }
    .card-title { font-size: 12px; font-weight: 700; color: #e4e4e7; margin-bottom: 8px; }
    input[type="text"], input[type="url"] {
      width: 100%;
      background: #0f0f0f;
      border: 1px solid #27272a;
      border-radius: 8px;
      color: #fff;
      padding: 8px 10px;
      font-size: 12px;
      margin-bottom: 8px;
    }
    .row { display: flex; gap: 6px; flex-wrap: wrap; }
    .btn {
      flex: 1;
      min-width: 80px;
      background: #27272a;
      color: #f4f4f5;
      border: 1px solid #3f3f46;
      border-radius: 8px;
      padding: 7px 10px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
    }
    .btn:hover:not(:disabled) { background: #3f3f46; }
    .btn.primary { background: #dc2626; border-color: #dc2626; color: #fff; }
    .btn.primary:hover:not(:disabled) { background: #ef4444; }
    .btn:disabled { opacity: 0.5; cursor: not-allowed; }
    .toggle {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 12px;
      color: #d4d4d8;
      margin: 8px 0;
      cursor: pointer;
    }
    .status { font-size: 11px; color: #a1a1aa; margin-top: 6px; min-height: 15px; }
  </style>
</head>
<body>
  <div class="head">
    <div class="brand">YouTube <span>האישי</span></div>
    <button class="link-btn" id="open-portal">פתח פורטל מלא</button>
  </div>

  <div class="card" id="active-video-card" style="display:none;">
    <div class="card-title" id="active-video-title">סרטון בדף הנוכחי</div>
    <div class="row">
      <button class="btn primary" id="tab-play">נגן כאן</button>
      <button class="btn" id="tab-mp4">הורד MP4</button>
      <button class="btn" id="tab-mp3">הורד MP3</button>
    </div>
    <div class="status" id="tab-status"></div>
  </div>

  <div class="card">
    <div class="card-title">פתיחה או הורדה מקישור</div>
    <input type="text" id="quick-url" placeholder="הדבק קישור YouTube או מזהה סרטון..." />
    <div class="row">
      <button class="btn primary" id="quick-play">נגן</button>
      <button class="btn" id="quick-mp4">MP4</button>
      <button class="btn" id="quick-mp3">MP3</button>
    </div>
    <div class="status" id="quick-status"></div>
  </div>

  <div class="card">
    <div class="card-title">הגדרות שרת ואוטומציה</div>
    <input type="url" id="server-url" placeholder="https://..." dir="ltr" />
    <label class="toggle">
      <span>הצג כפתורים ביוטיוב ובגוגל</span>
      <input type="checkbox" id="opt-inject" />
    </label>
    <label class="toggle">
      <span>פתח אוטומטית בדף חסימה</span>
      <input type="checkbox" id="opt-autoblock" />
    </label>
    <div class="row">
      <button class="btn" id="save-settings">שמור ובדוק חיבור</button>
    </div>
    <div class="status" id="server-status"></div>
  </div>

  <script src="config.js"></script>
  <script src="popup.js"></script>
</body>
</html>
`;

  const popupJs = `(function () {
  function extractVideoId(rawStr) {
    if (!rawStr) return null;
    let text = String(rawStr).trim();
    for (let i = 0; i < 3; i++) {
      try {
        const dec = decodeURIComponent(text);
        if (dec === text) break;
        text = dec;
      } catch {
        break;
      }
    }
    if (/^[a-zA-Z0-9_-]{11}$/.test(text)) return text;
    const patterns = [
      /(?:youtu\\.be\\/|youtube\\.com\\/(?:embed\\/|v\\/|watch\\?v=|watch\\?.+&v=|shorts\\/|live\\/))([a-zA-Z0-9_-]{11})/i,
      /[?&](?:v|video_id)=([a-zA-Z0-9_-]{11})/i,
    ];
    for (const p of patterns) {
      const m = text.match(p);
      if (m && m[1]) return m[1];
    }
    return null;
  }

  function base64ToUint8(b64) {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function popupDownload(videoId, mode, statusEl) {
    statusEl.textContent = mode === 'mp3' ? 'מכין MP3 בשרת...' : 'מכין MP4 בשרת...';
    const port = chrome.runtime.connect({ name: 'media-stream' });
    const chunks = [];
    port.onMessage.addListener((msg) => {
      if (msg.type === 'status') {
        statusEl.textContent = msg.text;
      } else if (msg.type === 'chunk') {
        chunks.push(base64ToUint8(msg.b64));
        statusEl.textContent = 'מוריד... ' + (msg.totalBytes / (1024 * 1024)).toFixed(1) + ' MB';
      } else if (msg.type === 'end') {
        port.disconnect();
        const ext = mode === 'mp3' ? 'mp3' : 'mp4';
        const mime = mode === 'mp3' ? 'audio/mpeg' : 'video/mp4';
        const blob = new Blob(chunks, { type: mime });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = videoId + '.' + ext;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        statusEl.textContent = 'ההורדה הושלמה!';
      } else if (msg.type === 'error') {
        port.disconnect();
        statusEl.textContent = msg.message || 'שגיאה בהורדה';
      }
    });
    port.postMessage({ action: 'start', videoId, mode });
  }

  const serverInput = document.getElementById('server-url');
  const injectChk = document.getElementById('opt-inject');
  const autoBlockChk = document.getElementById('opt-autoblock');
  const serverStatus = document.getElementById('server-status');
  const activeCard = document.getElementById('active-video-card');
  const activeTitle = document.getElementById('active-video-title');
  const tabStatus = document.getElementById('tab-status');
  const quickInput = document.getElementById('quick-url');
  const quickStatus = document.getElementById('quick-status');

  let currentTab = null;
  let tabVideoId = null;

  chrome.runtime.sendMessage({ type: 'GET_SETTINGS' }, (s) => {
    if (!s) return;
    serverInput.value = s.serverUrl || '';
    injectChk.checked = Boolean(s.autoInjectButtons);
    autoBlockChk.checked = Boolean(s.autoOpenOnBlock);
  });

  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    currentTab = tabs && tabs[0];
    if (!currentTab) return;
    const fromUrl = extractVideoId(currentTab.url);
    if (fromUrl) {
      tabVideoId = fromUrl;
      activeCard.style.display = 'block';
      activeTitle.textContent = (currentTab.title || fromUrl).slice(0, 60);
    } else {
      chrome.tabs.sendMessage(currentTab.id, { type: 'GET_PAGE_VIDEO' }, (res) => {
        if (chrome.runtime.lastError || !res || !res.videoId) return;
        tabVideoId = res.videoId;
        activeCard.style.display = 'block';
        activeTitle.textContent = (res.title || tabVideoId).slice(0, 60);
      });
    }
  });

  document.getElementById('tab-play').addEventListener('click', () => {
    if (!currentTab || !tabVideoId) return;
    chrome.tabs.sendMessage(currentTab.id, { type: 'OPEN_PLAYER', videoId: tabVideoId, mode: 'v' }, () => {
      if (chrome.runtime.lastError) {
        tabStatus.textContent = 'רענן את הדף פעם אחת או פתח בפורטל המלא';
      } else {
        window.close();
      }
    });
  });

  document.getElementById('tab-mp4').addEventListener('click', () => {
    if (tabVideoId) popupDownload(tabVideoId, 'v', tabStatus);
  });

  document.getElementById('tab-mp3').addEventListener('click', () => {
    if (tabVideoId) popupDownload(tabVideoId, 'mp3', tabStatus);
  });

  document.getElementById('quick-play').addEventListener('click', () => {
    const vid = extractVideoId(quickInput.value);
    if (!vid) {
      quickStatus.textContent = 'הדבק קישור או מזהה YouTube תקין';
      return;
    }
    if (currentTab) {
      chrome.tabs.sendMessage(currentTab.id, { type: 'OPEN_PLAYER', videoId: vid, mode: 'v' }, () => {
        if (chrome.runtime.lastError) {
          const base = serverInput.value.replace(/\\/+$/, '');
          if (base) chrome.tabs.create({ url: base });
        } else {
          window.close();
        }
      });
    }
  });

  document.getElementById('quick-mp4').addEventListener('click', () => {
    const vid = extractVideoId(quickInput.value);
    if (!vid) {
      quickStatus.textContent = 'הדבק קישור YouTube תקין';
      return;
    }
    popupDownload(vid, 'v', quickStatus);
  });

  document.getElementById('quick-mp3').addEventListener('click', () => {
    const vid = extractVideoId(quickInput.value);
    if (!vid) {
      quickStatus.textContent = 'הדבק קישור YouTube תקין';
      return;
    }
    popupDownload(vid, 'mp3', quickStatus);
  });

  document.getElementById('save-settings').addEventListener('click', () => {
    serverStatus.textContent = 'שומר ובודק חיבור לשרת...';
    const nextSettings = {
      serverUrl: serverInput.value.trim().replace(/\\/+$/, ''),
      autoInjectButtons: injectChk.checked,
      autoOpenOnBlock: autoBlockChk.checked,
      showBlockBanner: true,
    };
    chrome.runtime.sendMessage({ type: 'SAVE_SETTINGS', settings: nextSettings }, () => {
      chrome.runtime.sendMessage({ type: 'PING_SERVER', serverUrl: nextSettings.serverUrl }, (res) => {
        if (res && res.ok) {
          serverStatus.textContent = 'מחובר בהצלחה לשרת!';
        } else {
          serverStatus.textContent = (res && res.error) || 'שגיאה בחיבור לשרת';
        }
      });
    });
  });

  document.getElementById('open-portal').addEventListener('click', () => {
    const base = serverInput.value.trim().replace(/\\/+$/, '');
    if (base) chrome.tabs.create({ url: base });
  });
})();
`;

  return createZipBuffer([
    { name: 'manifest.json', content: JSON.stringify(manifest, null, 2) },
    { name: 'config.js', content: configJs },
    { name: 'background.js', content: backgroundJs },
    { name: 'content.js', content: contentJs },
    { name: 'popup.html', content: popupHtml },
    { name: 'popup.js', content: popupJs },
    { name: 'icons/icon16.png', content: createPlayIconPng(16) },
    { name: 'icons/icon48.png', content: createPlayIconPng(48) },
    { name: 'icons/icon128.png', content: createPlayIconPng(128) },
  ]);
}

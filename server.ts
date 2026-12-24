import express, { Request, Response } from 'express';
import path from 'path';
import fs from 'fs';
import net from 'net';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import { Innertube, Log } from 'youtubei.js';
import { buildExtensionZip } from './src/server/extensionBuilder.js';

Log.setLevel(Log.Level.NONE);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set('trust proxy', 1);
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json());

// Allow Chrome Extension requests to public/opaque endpoints cleanly
app.use(['/api/x', '/api/ext', '/api/watch-meta', '/api/find', '/api/browse'], (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

const CACHE_DIR = '/tmp/media_cache';
if (!fs.existsSync(CACHE_DIR)) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
}

const YT_DLP_PATH = '/tmp/yt-dlp-zip';
const YT_DLP_CACHE_DIR = '/tmp/yt-dlp-cache';
if (!fs.existsSync(YT_DLP_CACHE_DIR)) {
  fs.mkdirSync(YT_DLP_CACHE_DIR, { recursive: true });
}
const PYTHON_BIN = fs.existsSync('/usr/bin/python3') ? '/usr/bin/python3' : 'python3';
const FFMPEG_BIN = fs.existsSync('/usr/bin/ffmpeg') ? '/usr/bin/ffmpeg' : 'ffmpeg';
const NODE_BIN = process.execPath || '/usr/local/bin/node';
const XOR_BYTE = 0x5a;
const TOKEN_KEY = Buffer.from(process.env.TOKEN_KEY || 'yt-opaque-key-v1', 'utf8');

function xorMaskBuffer(buf: Buffer): Buffer {
  const out = Buffer.allocUnsafe(buf.length);
  for (let i = 0; i < buf.length; i++) {
    out[i] = buf[i] ^ XOR_BYTE;
  }
  return out;
}

function encodeOpaqueUrl(url: string): string {
  const raw = Buffer.from(url, 'utf8');
  const out = Buffer.allocUnsafe(raw.length);
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw[i] ^ TOKEN_KEY[i % TOKEN_KEY.length];
  }
  return out.toString('base64url');
}

function decodeOpaqueUrl(token: string): string {
  const enc = Buffer.from(token, 'base64url');
  const out = Buffer.allocUnsafe(enc.length);
  for (let i = 0; i < enc.length; i++) {
    out[i] = enc[i] ^ TOKEN_KEY[i % TOKEN_KEY.length];
  }
  return out.toString('utf8');
}

// Encode any external image URL into an opaque token without exposing base64('https://...')
function toThumbProxy(url?: string): string {
  if (!url) return '';
  if (url.startsWith('/api/x/i/')) return url;
  return `/api/x/i/${encodeOpaqueUrl(url)}`;
}

// ---------------------------------------------------------------------------
// Singleton Innertube (youtubei.js) client on Google Cloud server
// ---------------------------------------------------------------------------
let innertubePromise: Promise<Innertube> | null = null;
async function getInnertube(): Promise<Innertube> {
  if (!innertubePromise) {
    innertubePromise = Innertube.create({
      lang: 'he',
      location: 'IL',
    }).catch((err) => {
      innertubePromise = null;
      throw err;
    });
  }
  return innertubePromise;
}

function cleanBidi(str: string): string {
  return str.replace(/[\u200e\u200f\u202a-\u202e]/g, '').trim();
}

function mapInnertubeVideo(
  v: any,
  fallbackChannel?: { id?: string; name?: string }
) {
  if (!v) return null;

  if (v.type === 'LockupView' || v.content_id) {
    if (v.content_type && v.content_type !== 'VIDEO') return null;
    const id = v.content_id || v.id;
    if (!id || typeof id !== 'string' || !/^[a-zA-Z0-9_-]{11}$/.test(id)) return null;

    const rawThumb =
      v.content_image?.image?.[0]?.url ||
      `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

    const title = cleanBidi(
      v.metadata?.title?.text ||
        v.metadata?.title?.toString?.() ||
        'סרטון ללא כותרת'
    );

    let duration = '';
    const overlays = v.content_image?.overlays || [];
    for (const ov of overlays) {
      if (Array.isArray(ov?.badges) && ov.badges[0]?.text) {
        duration = cleanBidi(String(ov.badges[0].text));
        break;
      }
    }

    const parts: string[] = [];
    const rows = v.metadata?.metadata?.metadata_rows || [];
    for (const row of rows) {
      for (const part of row?.metadata_parts || []) {
        const txt = cleanBidi(part?.text?.text || part?.text?.toString?.() || '');
        if (txt) parts.push(txt);
      }
    }

    let channelTitle = fallbackChannel?.name || '';
    let viewText = '';
    let publishedText = '';

    for (const p of parts) {
      if (/צפיות|views/i.test(p)) {
        viewText = p;
      } else if (/לפני|ago|שעה|שעות|יום|ימים|שבוע|חודש|שנה/i.test(p)) {
        publishedText = p;
      } else if (!channelTitle && !/^•$/.test(p)) {
        channelTitle = p;
      }
    }

    const avatarRaw = v.metadata?.image?.avatar?.image?.[0]?.url;

    return {
      id,
      title,
      channelId: fallbackChannel?.id || '',
      channelTitle,
      channelAvatar: avatarRaw ? toThumbProxy(avatarRaw) : undefined,
      thumbnailUrl: toThumbProxy(rawThumb),
      duration,
      viewText,
      publishedText,
    };
  }

  const id = v.id || v.video_id;
  if (!id || typeof id !== 'string') return null;

  const thumbs = v.thumbnails || v.thumbnail || [];
  const rawThumb =
    (Array.isArray(thumbs) && thumbs[0]?.url) ||
    `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

  const title = cleanBidi(
    typeof v.title === 'string'
      ? v.title
      : v.title?.toString?.() || v.title?.text || 'סרטון ללא כותרת'
  );

  const channelTitle = cleanBidi(
    v.author?.name ||
      v.channel?.name ||
      (typeof v.byline_text === 'string' ? v.byline_text : v.byline_text?.toString?.()) ||
      fallbackChannel?.name ||
      ''
  );

  const channelId = v.author?.id || v.channel?.id || fallbackChannel?.id || '';
  const channelAvatar = v.author?.thumbnails?.[0]?.url
    ? toThumbProxy(v.author.thumbnails[0].url)
    : undefined;

  const duration =
    v.duration?.text ||
    v.length_text?.text ||
    v.length_text?.toString?.() ||
    '';

  const viewText =
    v.short_view_count?.text ||
    v.view_count?.text ||
    v.views?.text ||
    '';

  const publishedText = v.published?.text || v.published_time?.text || '';

  return {
    id,
    title,
    channelId,
    channelTitle,
    channelAvatar,
    thumbnailUrl: toThumbProxy(rawThumb),
    duration,
    viewText,
    publishedText,
  };
}

// ---------------------------------------------------------------------------
// Pre-verified YouTube Proxy Pool + yt-dlp Binary Manager
// ---------------------------------------------------------------------------
let ytDlpReadyPromise: Promise<string> | null = null;
async function ensureYtDlp(): Promise<string> {
  if (fs.existsSync(YT_DLP_PATH) && fs.statSync(YT_DLP_PATH).size > 500_000) {
    return YT_DLP_PATH;
  }
  if (!ytDlpReadyPromise) {
    ytDlpReadyPromise = (async () => {
      try {
        const res = await fetch(
          'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp',
          { signal: AbortSignal.timeout(25000) }
        );
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        fs.writeFileSync(YT_DLP_PATH, buf);
        fs.chmodSync(YT_DLP_PATH, 0o755);
        return YT_DLP_PATH;
      } catch (err) {
        ytDlpReadyPromise = null;
        throw err;
      }
    })();
  }
  return ytDlpReadyPromise;
}

let verifiedYtProxies: string[] = [];
let tcpLiveProxies: string[] = [];
const proxyCooldowns = new Map<string, number>();
let lastVerifiedRefresh = 0;
let proxyRefreshPromise: Promise<string[]> | null = null;

function isProxyCooledDown(proxy: string): boolean {
  const until = proxyCooldowns.get(proxy);
  if (!until) return false;
  if (Date.now() > until) {
    proxyCooldowns.delete(proxy);
    return false;
  }
  return true;
}

function demoteProxy(proxy: string) {
  proxyCooldowns.set(proxy, Date.now() + 4 * 60 * 1000);
  verifiedYtProxies = verifiedYtProxies.filter((p) => p !== proxy);
}

function promoteProxy(proxy: string) {
  proxyCooldowns.delete(proxy);
  verifiedYtProxies = [proxy, ...verifiedYtProxies.filter((p) => p !== proxy)].slice(0, 8);
}

function probeHttpConnect(proxy: string): Promise<string | null> {
  return new Promise((resolve) => {
    const [host, portStr] = proxy.split(':');
    const port = Number(portStr);
    if (!host || !port) {
      resolve(null);
      return;
    }
    const sock = net.connect({ host, port });
    let finished = false;
    const timer = setTimeout(() => done(false), 1500);
    const done = (ok: boolean) => {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        sock.destroy();
        resolve(ok ? `http://${proxy}` : null);
      }
    };
    sock.on('connect', () => {
      sock.write('CONNECT www.youtube.com:443 HTTP/1.1\r\nHost: www.youtube.com:443\r\n\r\n');
    });
    sock.on('data', (chunk) => done(chunk.toString().includes('200')));
    sock.on('error', () => done(false));
  });
}

function probeSocks5Connect(proxy: string): Promise<string | null> {
  return new Promise((resolve) => {
    const [host, portStr] = proxy.split(':');
    const port = Number(portStr);
    if (!host || !port) {
      resolve(null);
      return;
    }
    const sock = net.connect({ host, port });
    let finished = false;
    const timer = setTimeout(() => done(false), 1800);
    const done = (ok: boolean) => {
      if (!finished) {
        finished = true;
        clearTimeout(timer);
        sock.destroy();
        resolve(ok ? `socks5h://${proxy}` : null);
      }
    };
    sock.on('connect', () => sock.write(Buffer.from([0x05, 0x01, 0x00])));
    sock.on('data', (chunk) => done(chunk.length >= 2 && chunk[0] === 0x05 && chunk[1] === 0x00));
    sock.on('error', () => done(false));
  });
}

function probeYouTubeHttps204(proxyUrl: string): Promise<string | null> {
  return new Promise((resolve) => {
    const proc = spawn('curl', [
      '-sS',
      '-m',
      '4',
      '-x',
      proxyUrl,
      'https://www.youtube.com/generate_204',
      '-o',
      '/dev/null',
      '-w',
      '%{http_code}',
    ]);
    let out = '';
    proc.stdout.on('data', (d) => (out += d.toString()));
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve(null);
    }, 4500);
    proc.on('close', (code) => {
      clearTimeout(timer);
      resolve(code === 0 && out.trim() === '204' ? proxyUrl : null);
    });
    proc.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
  });
}

function diversifySubnets(proxies: string[]): string[] {
  const seenPrefix = new Set<string>();
  const primary: string[] = [];
  const secondary: string[] = [];
  for (const p of proxies) {
    const clean = p.replace(/^(http|socks5h?):\/\//, '');
    const parts = clean.split('.');
    const prefix = `${parts[0]}.${parts[1]}`;
    if (!seenPrefix.has(prefix)) {
      seenPrefix.add(prefix);
      primary.push(p);
    } else {
      secondary.push(p);
    }
  }
  return [...primary, ...secondary];
}

function verifyProxyWithYtDlp(ytDlp: string, proxyUrl: string): Promise<string | null> {
  return new Promise((resolve) => {
    const proc = spawn(PYTHON_BIN, [
      ytDlp,
      '--cache-dir',
      YT_DLP_CACHE_DIR,
      '--js-runtimes',
      `node:${NODE_BIN}`,
      '--proxy',
      proxyUrl,
      '--socket-timeout',
      '6',
      '--retries',
      '2',
      '--extractor-retries',
      '1',
      '--no-playlist',
      '--no-warnings',
      '-f',
      '18/best[ext=mp4]/bv*+ba/b',
      '--get-url',
      'https://www.youtube.com/watch?v=KlZbskgbJUA',
    ]);
    let out = '';
    proc.stdout.on('data', (d) => (out += d.toString()));
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve(null);
    }, 15000);
    proc.on('close', (code) => {
      clearTimeout(timer);
      const ok = code === 0 && out.includes('http');
      resolve(ok ? proxyUrl : null);
    });
    proc.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
  });
}

const CLOUD_ASN_RE =
  /amazon|aws|microsoft|azure|google|alibaba|digitalocean|hetzner|ovh|linode|vultr|oracle|tencent|huawei|ucloud|choopa|datacamp/i;

async function refreshVerifiedProxies(force = false): Promise<string[]> {
  const now = Date.now();
  if (!force && verifiedYtProxies.length >= 2 && now - lastVerifiedRefresh < 3 * 60 * 1000) {
    return verifiedYtProxies;
  }
  if (proxyRefreshPromise) return proxyRefreshPromise;

  proxyRefreshPromise = (async () => {
    try {
      const ytDlp = await ensureYtDlp();
      const nonHostingCands: string[] = [];
      const secondaryCands: string[] = [];

      await Promise.all([
        (async () => {
          try {
            const res = await fetch(
              'https://api.proxyscrape.com/v4/free-proxy-list/get?request=display_proxies&proxy_format=protocolipport&format=json&timeout=4000',
              { signal: AbortSignal.timeout(5000) }
            );
            if (!res.ok) return;
            const data: any = await res.json();
            const filtered = (data?.proxies || [])
              .filter(
                (p: any) =>
                  p.alive &&
                  (p.protocol === 'http' || p.protocol === 'socks5') &&
                  p.ip_data &&
                  p.ip_data.hosting === false
              )
              .sort((a: any, b: any) => (b.uptime || 0) - (a.uptime || 0));
            for (const p of filtered) {
              const url =
                (p.protocol === 'socks5' ? 'socks5h://' : 'http://') + `${p.ip}:${p.port}`;
              if (!isProxyCooledDown(url)) nonHostingCands.push(url);
            }
          } catch {
            // ignore
          }
        })(),
        (async () => {
          try {
            const res = await fetch(
              'https://proxylist.geonode.com/api/proxy-list?limit=150&page=1&sort_by=lastChecked&sort_type=desc',
              { signal: AbortSignal.timeout(5000) }
            );
            if (!res.ok) return;
            const data: any = await res.json();
            for (const item of data?.data || []) {
              const addr = `${item.ip}:${item.port}`;
              if (!/^\d+\.\d+\.\d+\.\d+:\d+$/.test(addr)) continue;
              const orgText = `${item.isp || ''} ${item.org || ''}`;
              if (CLOUD_ASN_RE.test(orgText)) continue;
              const protos: string[] = item.protocols || [];
              const url = protos.includes('socks5')
                ? `socks5h://${addr}`
                : protos.includes('http') || protos.includes('https')
                  ? `http://${addr}`
                  : '';
              if (url && !isProxyCooledDown(url)) secondaryCands.push(url);
            }
          } catch {
            // ignore
          }
        })(),
      ]);

      const ranked = diversifySubnets([
        ...nonHostingCands,
        ...secondaryCands,
      ]).slice(0, 240);

      // Direct YouTube HTTPS 204 test in gentle batches of 30 (handles TCP + TLS + YouTube reachability in 1 step)
      const ytReachable: string[] = [];
      for (let i = 0; i < ranked.length && ytReachable.length < 14; i += 30) {
        const res = await Promise.all(ranked.slice(i, i + 30).map(probeYouTubeHttps204));
        for (const ok of res) {
          if (ok && !ytReachable.includes(ok)) ytReachable.push(ok);
        }
        // Immediately expose partial winners so active sessions don't stall
        if (ytReachable.length > 0) {
          tcpLiveProxies = diversifySubnets([
            ...verifiedYtProxies.filter((p) => !isProxyCooledDown(p)),
            ...ytReachable,
          ]);
        }
      }

      if (ytReachable.length === 0) {
        return verifiedYtProxies.length > 0 ? verifiedYtProxies : tcpLiveProxies;
      }

      // Verify top YouTube-204 non-hosting proxies with yt-dlp in gentle batches of 3
      const found: string[] = [];
      for (let i = 0; i < Math.min(ytReachable.length, 9) && found.length < 4; i += 3) {
        const batch = ytReachable.slice(i, i + 3);
        const waveRes = await Promise.all(batch.map((p) => verifyProxyWithYtDlp(ytDlp, p)));
        for (const ok of waveRes) {
          if (ok && !found.includes(ok)) found.push(ok);
        }
      }

      if (found.length > 0) {
        verifiedYtProxies = diversifySubnets([
          ...found,
          ...verifiedYtProxies.filter((p) => !isProxyCooledDown(p)),
        ]).slice(0, 8);
        lastVerifiedRefresh = Date.now();
      }
      return verifiedYtProxies.length > 0 ? verifiedYtProxies : tcpLiveProxies;
    } finally {
      proxyRefreshPromise = null;
    }
  })();

  return proxyRefreshPromise;
}

// ---------------------------------------------------------------------------
// Progressive fMP4 / AAC / MP3 Streaming Engine with Live Chunks & Disk Cache
// ---------------------------------------------------------------------------
type StreamMode = 'v' | 'a' | 'mp3';

interface StreamSession {
  sid: string;
  key: string; // `${videoId}_${mode}`
  videoId: string;
  mode: StreamMode;
  status: 'starting' | 'streaming' | 'ready' | 'error';
  chunks: Buffer[];
  totalBytes: number;
  listeners: Set<(chunk: Buffer | null, err?: string) => void>;
  error?: string;
}

const sessionsBySid = new Map<string, StreamSession>();
const activeByKey = new Map<string, StreamSession>();

function sanitizeVideoId(raw: string): string | null {
  const clean = raw.trim();
  return /^[a-zA-Z0-9_-]{11}$/.test(clean) ? clean : null;
}

function getCachePath(videoId: string, mode: StreamMode) {
  const ext = mode === 'mp3' ? 'mp3' : mode === 'a' ? 'm4a' : 'mp4';
  return path.join(CACHE_DIR, `${videoId}.${ext}`);
}

function isFileReady(filePath: string) {
  return fs.existsSync(filePath) && fs.statSync(filePath).size > 25_000;
}

function spawnLocalMp3Transcode(
  inputPath: string,
  onChunk: (buf: Buffer) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const ffProc = spawn(FFMPEG_BIN, [
      '-loglevel',
      'error',
      '-i',
      inputPath,
      '-vn',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '192k',
      '-f',
      'mp3',
      'pipe:1',
    ]);
    ffProc.stdout.on('data', (chunk: Buffer) => onChunk(chunk));
    ffProc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg mp3 code ${code}`));
    });
    ffProc.on('error', reject);
  });
}

function spawnMediaPipeline(
  ytDlp: string,
  proxyUrl: string,
  videoId: string,
  mode: StreamMode,
  onFirstData: () => void,
  onChunk: (buf: Buffer) => void,
  abortSignal: AbortSignal
): Promise<string> {
  return new Promise((resolve, reject) => {
    if (abortSignal.aborted) {
      reject(new Error('aborted'));
      return;
    }

    const ytArgs = [
      ytDlp,
      '--cache-dir',
      YT_DLP_CACHE_DIR,
      '--js-runtimes',
      `node:${NODE_BIN}`,
      '--proxy',
      proxyUrl,
      '--socket-timeout',
      '5',
      '--retries',
      '1',
      '--extractor-retries',
      '0',
      '--no-playlist',
      '--no-warnings',
      '-f',
      mode === 'a' || mode === 'mp3'
        ? '140/bestaudio[ext=m4a]/18/bestaudio/best'
        : '18/22/best[vcodec^=avc1][acodec^=mp4a][ext=mp4]/best[ext=mp4]/bv*+ba/b',
      '-o',
      '-',
      `https://www.youtube.com/watch?v=${videoId}`,
    ];

    const ffArgs =
      mode === 'mp3'
        ? [
            '-loglevel',
            'error',
            '-probesize',
            '64k',
            '-analyzeduration',
            '300000',
            '-i',
            'pipe:0',
            '-vn',
            '-c:a',
            'libmp3lame',
            '-b:a',
            '192k',
            '-f',
            'mp3',
            'pipe:1',
          ]
        : mode === 'a'
          ? [
              '-loglevel',
              'error',
              '-probesize',
              '64k',
              '-analyzeduration',
              '300000',
              '-i',
              'pipe:0',
              '-vn',
              '-c:a',
              'aac',
              '-b:a',
              '128k',
              '-movflags',
              'frag_keyframe+empty_moov+default_base_moof',
              '-f',
              'mp4',
              'pipe:1',
            ]
          : [
              '-loglevel',
              'error',
              '-probesize',
              '64k',
              '-analyzeduration',
              '300000',
              '-i',
              'pipe:0',
              '-c',
              'copy',
              '-movflags',
              'frag_keyframe+empty_moov+default_base_moof',
              '-f',
              'mp4',
              'pipe:1',
            ];

    const ytProc = spawn(PYTHON_BIN, ytArgs);
    const ffProc = spawn(FFMPEG_BIN, ffArgs);

    ytProc.stdout.pipe(ffProc.stdin);
    ffProc.stdin.on('error', () => {});
    ytProc.stdout.on('error', () => {});

    let gotFirst = false;
    let settled = false;
    let ytStderr = '';

    const killAll = () => {
      try {
        ytProc.kill('SIGKILL');
      } catch {
        // ignore
      }
      try {
        ffProc.kill('SIGKILL');
      } catch {
        // ignore
      }
    };

    const failWith = (msg: string, demote = true) => {
      if (settled) return;
      settled = true;
      clearTimeout(firstChunkTimer);
      if (idleTimer) clearTimeout(idleTimer);
      abortSignal.removeEventListener('abort', onAbort);
      killAll();
      if (demote) demoteProxy(proxyUrl);
      reject(new Error(msg));
    };

    const firstChunkTimer = setTimeout(() => {
      if (!gotFirst && !settled) {
        failWith('first-chunk-timeout', true);
      }
    }, 15000);

    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    const resetIdle = () => {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        if (!settled) {
          failWith('stream-stalled', true);
        }
      }, 18000);
    };

    const onAbort = () => {
      failWith('aborted', false);
    };
    abortSignal.addEventListener('abort', onAbort, { once: true });

    ytProc.stderr.on('data', (chunk: Buffer) => {
      ytStderr += chunk.toString();
      if (
        !gotFirst &&
        /video unavailable|private video|has been removed|does not exist|members-only/i.test(ytStderr)
      ) {
        failWith('VIDEO_UNAVAILABLE', false);
      }
    });

    ytProc.on('close', (code) => {
      if (!gotFirst && code !== 0 && !settled) {
        if (
          /video unavailable|private video|has been removed|does not exist|members-only/i.test(
            ytStderr
          )
        ) {
          failWith('VIDEO_UNAVAILABLE', false);
        } else {
          failWith(`yt-dlp code ${code}`, true);
        }
      }
    });

    ffProc.stdout.on('data', (chunk: Buffer) => {
      if (settled || abortSignal.aborted) return;
      if (!gotFirst) {
        gotFirst = true;
        clearTimeout(firstChunkTimer);
        onFirstData();
      }
      resetIdle();
      onChunk(chunk);
    });

    ffProc.on('close', (code) => {
      clearTimeout(firstChunkTimer);
      if (idleTimer) clearTimeout(idleTimer);
      abortSignal.removeEventListener('abort', onAbort);
      if (settled) return;
      settled = true;
      if (gotFirst && code === 0) {
        resolve(proxyUrl);
      } else {
        killAll();
        demoteProxy(proxyUrl);
        reject(new Error(`ffmpeg code ${code}`));
      }
    });

    ffProc.on('error', (err) => {
      clearTimeout(firstChunkTimer);
      if (idleTimer) clearTimeout(idleTimer);
      abortSignal.removeEventListener('abort', onAbort);
      if (!settled) {
        settled = true;
        killAll();
        demoteProxy(proxyUrl);
        reject(err);
      }
    });
  });
}

async function runStreamingSession(session: StreamSession) {
  const cachePath = getCachePath(session.videoId, session.mode);

  try {
    // Fast-path for MP3 if video (.mp4) or audio (.m4a) is already cached locally on disk!
    if (session.mode === 'mp3') {
      const existingSource = [
        getCachePath(session.videoId, 'a'),
        getCachePath(session.videoId, 'v'),
      ].find(isFileReady);

      if (existingSource) {
        session.status = 'streaming';
        await spawnLocalMp3Transcode(existingSource, (chunk) => {
          session.chunks.push(chunk);
          session.totalBytes += chunk.length;
          session.listeners.forEach((cb) => cb(chunk));
        });
        if (session.totalBytes > 15_000) {
          fs.writeFileSync(cachePath, Buffer.concat(session.chunks));
          session.status = 'ready';
          session.listeners.forEach((cb) => cb(null));
          session.listeners.clear();
          return;
        }
        session.chunks = [];
        session.totalBytes = 0;
      }
    }

    const ytDlp = await ensureYtDlp();
    let pool = verifiedYtProxies.filter((p) => !isProxyCooledDown(p));
    let fallbackTcp = tcpLiveProxies.filter((p) => !isProxyCooledDown(p));

    if (pool.length < 1 && fallbackTcp.length < 3) {
      await refreshVerifiedProxies(true);
      pool = verifiedYtProxies.filter((p) => !isProxyCooledDown(p));
      fallbackTcp = tcpLiveProxies.filter((p) => !isProxyCooledDown(p));
    } else if (pool.length < 2) {
      refreshVerifiedProxies(true).catch(() => {});
    }

    const candidates = diversifySubnets([...pool, ...fallbackTcp]).slice(0, 12);
    let succeeded = false;
    let unavailable = false;

    for (let offset = 0; offset < candidates.length && !succeeded && !unavailable; offset += 4) {
      const batch = candidates.slice(offset, offset + 4);
      if (batch.length === 0) break;

      let winnerIndex = -1;
      const attemptControllers = batch.map(() => new AbortController());
      const attemptBuffers: Buffer[][] = batch.map(() => []);

      try {
        const winProxy = await Promise.any(
          batch.map((proxyUrl, idx) =>
            spawnMediaPipeline(
              ytDlp,
              proxyUrl,
              session.videoId,
              session.mode,
              () => {
                if (winnerIndex === -1) {
                  winnerIndex = idx;
                  session.status = 'streaming';
                  attemptControllers.forEach((ctrl, j) => {
                    if (j !== idx) ctrl.abort();
                  });
                  for (const prev of attemptBuffers[idx]) {
                    session.chunks.push(prev);
                    session.totalBytes += prev.length;
                    session.listeners.forEach((cb) => cb(prev));
                  }
                  attemptBuffers[idx] = [];
                }
              },
              (chunk) => {
                if (winnerIndex === idx) {
                  session.chunks.push(chunk);
                  session.totalBytes += chunk.length;
                  session.listeners.forEach((cb) => cb(chunk));
                } else if (winnerIndex === -1) {
                  attemptBuffers[idx].push(chunk);
                }
              },
              attemptControllers[idx].signal
            )
          )
        );

        promoteProxy(winProxy);

        if (session.totalBytes > 25_000) {
          fs.writeFileSync(cachePath, Buffer.concat(session.chunks));
          session.status = 'ready';
          session.listeners.forEach((cb) => cb(null));
          session.listeners.clear();
          succeeded = true;
          break;
        }
      } catch (aggErr: any) {
        attemptControllers.forEach((c) => c.abort());
        const errs: any[] = Array.isArray(aggErr?.errors) ? aggErr.errors : [aggErr];
        if (errs.some((e) => e?.message === 'VIDEO_UNAVAILABLE')) {
          unavailable = true;
          break;
        }
        if (winnerIndex !== -1 && session.totalBytes > 100_000) {
          session.status = 'ready';
          session.listeners.forEach((cb) => cb(null));
          session.listeners.clear();
          succeeded = true;
          break;
        }
        session.chunks = [];
        session.totalBytes = 0;
      }
    }

    if (!succeeded) {
      if (!unavailable) {
        refreshVerifiedProxies(true).catch(() => {});
      }
      session.status = 'error';
      session.error = unavailable
        ? 'הסרטון אינו זמין, פרטי או הוסר מיוטיוב'
        : 'לא הצלחנו לפתוח זרם מהיר לסרטון זה כרגע';
      session.listeners.forEach((cb) => cb(null, session.error));
      session.listeners.clear();
      activeByKey.delete(session.key);
    } else if (verifiedYtProxies.length < 3) {
      refreshVerifiedProxies(true).catch(() => {});
    }
  } catch (err: any) {
    session.status = 'error';
    session.error = err?.message || 'שגיאה בטעינת הזרם';
    session.listeners.forEach((cb) => cb(null, session.error));
    session.listeners.clear();
    activeByKey.delete(session.key);
  }
}

// ---------------------------------------------------------------------------
// API 1: Browse Home / Categories (Server-side YouTube via Innertube)
// ---------------------------------------------------------------------------
const CATEGORY_QUERIES: Record<string, string> = {
  all: 'מוזיקה ישראלית או יהודית חדשה 2026 OR חדשות ישראל היום',
  trending: 'הסרטונים החמים בישראל השבוע',
  jewish_music: 'מוזיקה חסידית יהודית חדשה קליפ רשמי',
  music: 'שירים ישראלים חדשים קליפ רשמי',
  torah: 'שיעור תורה הרצאה מחזקת',
  news: 'חדשות הערב ערוץ ישראל',
  tech: 'טכנולוגיה מחשבים בינה מלאכותית סקירה',
};

app.post('/api/browse', async (req: Request, res: Response) => {
  try {
    const category = String(req.body?.category || 'all');
    const query = CATEGORY_QUERIES[category] || CATEGORY_QUERIES.all;
    const yt = await getInnertube();
    const result = await yt.search(query, { type: 'video' });
    const videos = (result.videos || [])
      .map((v: any) => mapInnertubeVideo(v))
      .filter((v): v is NonNullable<typeof v> => Boolean(v))
      .slice(0, 24);
    res.json({ videos });
  } catch (err: any) {
    console.error('Browse error:', err);
    res.status(500).json({ error: err?.message || 'שגיאה בטעינת דף הבית' });
  }
});

// ---------------------------------------------------------------------------
// API 2: Search Videos & Channels (Server-side YouTube via Innertube)
// ---------------------------------------------------------------------------
app.post('/api/find', async (req: Request, res: Response) => {
  try {
    const query = String(req.body?.query || '').trim();
    if (!query) {
      res.status(400).json({ error: 'חסרה מילת חיפוש' });
      return;
    }

    const yt = await getInnertube();
    const result = await yt.search(query);

    const videos = (result.videos || [])
      .map((v: any) => mapInnertubeVideo(v))
      .filter((v): v is NonNullable<typeof v> => Boolean(v))
      .slice(0, 32);

    const channels = (result.channels || []).slice(0, 6).map((ch: any) => ({
      id: ch.id || ch.author?.id || '',
      title: cleanBidi(ch.author?.name || ch.title?.toString?.() || ''),
      description: cleanBidi(ch.description_snippet?.toString?.() || ''),
      thumbnailUrl: toThumbProxy(
        ch.author?.thumbnails?.[0]?.url || ch.thumbnails?.[0]?.url
      ),
      subscriberCount: cleanBidi(ch.subscriber_count?.toString?.() || ''),
    }));

    res.json({ videos, channels });
  } catch (err: any) {
    console.error('Search error:', err);
    res.status(500).json({ error: err?.message || 'שגיאה בחיפוש ביוטיוב' });
  }
});

// ---------------------------------------------------------------------------
// API 3: Channel Page Details & Videos (Server-side YouTube via Innertube)
// ---------------------------------------------------------------------------
app.post('/api/channel', async (req: Request, res: Response) => {
  try {
    const channelId = String(req.body?.channelId || '').trim();
    if (!channelId) {
      res.status(400).json({ error: 'חסר מזהה ערוץ' });
      return;
    }

    const yt = await getInnertube();
    const ch = await yt.getChannel(channelId);
    const vidsTab = await ch.getVideos();

    const meta = ch.metadata as any;
    const channelTitle = cleanBidi(meta?.title || 'ערוץ YouTube');
    const avatarUrl =
      meta?.avatar?.[0]?.url ||
      meta?.thumbnail?.[0]?.url ||
      (ch.header as any)?.author?.thumbnails?.[0]?.url ||
      '';

    const videos = (vidsTab.videos || [])
      .map((v: any) => mapInnertubeVideo(v, { id: channelId, name: channelTitle }))
      .filter((v): v is NonNullable<typeof v> => Boolean(v))
      .slice(0, 30);

    res.json({
      channel: {
        id: channelId,
        title: channelTitle,
        description: meta?.description || '',
        thumbnailUrl: toThumbProxy(avatarUrl),
        subscriberCount: cleanBidi(meta?.subscriber_count?.toString?.() || ''),
      },
      videos,
    });
  } catch (err: any) {
    console.error('Channel error:', err);
    res.status(500).json({ error: err?.message || 'שגיאה בטעינת הערוץ' });
  }
});

// ---------------------------------------------------------------------------
// API 4: Watch Metadata, Related Videos & Comments
// ---------------------------------------------------------------------------
app.post('/api/watch-meta', async (req: Request, res: Response) => {
  const videoId = sanitizeVideoId(String(req.body?.videoId || ''));
  if (!videoId) {
    res.status(400).json({ error: 'מזהה סרטון לא תקין' });
    return;
  }

  let title = '';
  let authorName = '';
  let thumbnailUrl = toThumbProxy(`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`);
  let related: any[] = [];
  let comments: any[] = [];

  try {
    const yt = await getInnertube();
    const [oembedRes, infoRes, commentsRes] = await Promise.allSettled([
      fetch(
        `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${videoId}&format=json`,
        { signal: AbortSignal.timeout(4000) }
      ),
      yt.getInfo(videoId),
      yt.getComments(videoId),
    ]);

    if (oembedRes.status === 'fulfilled' && oembedRes.value.ok) {
      const d = (await oembedRes.value.json()) as Record<string, string>;
      if (d.title) title = d.title;
      if (d.author_name) authorName = d.author_name;
      if (d.thumbnail_url) thumbnailUrl = toThumbProxy(d.thumbnail_url);
    }

    if (infoRes.status === 'fulfilled' && infoRes.value) {
      const info = infoRes.value;
      if (!title) {
        title = cleanBidi(
          info.basic_info?.title || info.primary_info?.title?.toString?.() || ''
        );
      }
      if (!authorName) {
        authorName = cleanBidi(
          info.basic_info?.author ||
            info.secondary_info?.owner?.author?.name ||
            ''
        );
      }
      related = (info.watch_next_feed || [])
        .map((v: any) => mapInnertubeVideo(v))
        .filter((v): v is NonNullable<typeof v> => Boolean(v))
        .slice(0, 15);
    }

    if (commentsRes.status === 'fulfilled' && commentsRes.value?.contents) {
      comments = commentsRes.value.contents.slice(0, 20).map((thread: any) => {
        const c = thread.comment;
        return {
          id: c?.comment_id || Math.random().toString(36).slice(2),
          authorName: c?.author?.name || 'משתמש',
          authorAvatar: toThumbProxy(c?.author?.thumbnails?.[0]?.url),
          text: c?.content?.toString?.() || '',
          likeCount: c?.like_count || '0',
          publishedAt: c?.published_time?.toString?.() || '',
        };
      });
    }
  } catch (err) {
    console.warn('watch-meta error:', err);
  }

  res.json({
    id: videoId,
    title: title || `סרטון (${videoId})`,
    authorName,
    thumbnailUrl,
    related,
    comments,
  });
});

// ---------------------------------------------------------------------------
// API 5: Google Account Personal Data (Subscriptions, Playlists, Liked)
// ---------------------------------------------------------------------------
app.post('/api/account', async (req: Request, res: Response) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing Google OAuth Bearer token' });
    return;
  }

  const action = String(req.body?.action || '');
  let targetUrl = '';

  if (action === 'subscriptions') {
    targetUrl =
      'https://www.googleapis.com/youtube/v3/subscriptions?part=snippet&mine=true&maxResults=40&order=relevance';
  } else if (action === 'liked') {
    targetUrl =
      'https://www.googleapis.com/youtube/v3/videos?part=snippet,contentDetails,statistics&myRating=like&maxResults=24';
  } else if (action === 'playlists') {
    targetUrl =
      'https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails&mine=true&maxResults=25';
  } else if (action === 'playlistItems' && req.body?.playlistId) {
    const pid = encodeURIComponent(String(req.body.playlistId));
    targetUrl = `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet,contentDetails&playlistId=${pid}&maxResults=30`;
  } else if (action === 'subFeed') {
    const channelIds: string[] = Array.isArray(req.body?.channelIds)
      ? req.body.channelIds.slice(0, 6)
      : [];
    if (channelIds.length === 0) {
      res.json({ videos: [] });
      return;
    }
    try {
      const yt = await getInnertube();
      const lists = await Promise.all(
        channelIds.map(async (cid) => {
          try {
            const ch = await yt.getChannel(cid);
            const vids = await ch.getVideos();
            return (vids.videos || [])
              .slice(0, 4)
              .map((v: any) => mapInnertubeVideo(v, { id: cid }))
              .filter((v): v is NonNullable<typeof v> => Boolean(v));
          } catch {
            return [];
          }
        })
      );
      res.json({ videos: lists.flat() });
      return;
    } catch {
      res.json({ videos: [] });
      return;
    }
  } else {
    res.status(400).json({ error: 'Invalid account action' });
    return;
  }

  try {
    const gRes = await fetch(targetUrl, {
      headers: { Authorization: authHeader, Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
    const data = (await gRes.json()) as any;
    if (!gRes.ok) {
      res.status(gRes.status).json({
        error: data?.error?.message || 'Google YouTube API Error',
        reason: data?.error?.errors?.[0]?.reason || '',
      });
      return;
    }

    if (action === 'subscriptions') {
      const channels = (data.items || []).map((item: any) => ({
        id: item.snippet?.resourceId?.channelId || '',
        title: item.snippet?.title || '',
        description: item.snippet?.description || '',
        thumbnailUrl: toThumbProxy(
          item.snippet?.thumbnails?.medium?.url || item.snippet?.thumbnails?.default?.url
        ),
      }));
      res.json({ channels });
      return;
    }

    if (action === 'playlists') {
      const playlists = (data.items || []).map((item: any) => ({
        id: item.id,
        title: item.snippet?.title || 'ללא שם',
        description: item.snippet?.description || '',
        thumbnailUrl: toThumbProxy(
          item.snippet?.thumbnails?.high?.url ||
            item.snippet?.thumbnails?.medium?.url ||
            item.snippet?.thumbnails?.default?.url
        ),
        itemCount: item.contentDetails?.itemCount || 0,
      }));
      res.json({ playlists });
      return;
    }

    const videos = (data.items || [])
      .map((item: any) => {
        const vid =
          typeof item.id === 'string'
            ? item.id
            : item.contentDetails?.videoId || item.snippet?.resourceId?.videoId || '';
        if (!vid) return null;
        const thumbs = item.snippet?.thumbnails || {};
        const thumb =
          thumbs.high?.url ||
          thumbs.medium?.url ||
          thumbs.default?.url ||
          `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`;
        return {
          id: vid,
          title: item.snippet?.title || 'ללא כותרת',
          channelId: item.snippet?.channelId || '',
          channelTitle: item.snippet?.channelTitle || item.snippet?.videoOwnerChannelTitle || '',
          thumbnailUrl: toThumbProxy(thumb),
          publishedText: item.snippet?.publishedAt
            ? new Date(item.snippet.publishedAt).toLocaleDateString('he-IL')
            : '',
          viewText: item.statistics?.viewCount
            ? `${Number(item.statistics.viewCount).toLocaleString('he-IL')} צפיות`
            : '',
        };
      })
      .filter(Boolean);

    res.json({ videos });
  } catch (err: any) {
    res.status(502).json({ error: err?.message || 'Failed to contact Google servers' });
  }
});

// ---------------------------------------------------------------------------
// API 6: Opaque XOR-Masked Image Proxy (Prevents ISP image pixelation)
// ---------------------------------------------------------------------------
const ALLOWED_IMG_HOSTS = ['ytimg.com', 'ggpht.com', 'googleusercontent.com', 'youtube.com'];

app.get('/api/x/i/:token', async (req: Request, res: Response) => {
  try {
    const rawUrl = decodeOpaqueUrl(String(req.params.token));
    const parsed = new URL(rawUrl);
    const hostOk = ALLOWED_IMG_HOSTS.some(
      (d) => parsed.hostname === d || parsed.hostname.endsWith(`.${d}`)
    );
    if (!hostOk) {
      res.status(403).send('Forbidden host');
      return;
    }

    const upstream = await fetch(parsed.toString(), {
      headers: { 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(6000),
    });
    if (!upstream.ok) {
      res.status(upstream.status).send('Not found');
      return;
    }

    const buf = Buffer.from(await upstream.arrayBuffer());
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(xorMaskBuffer(buf));
  } catch {
    res.status(404).send('Invalid asset');
  }
});

// ---------------------------------------------------------------------------
// API 7: Opaque Progressive Stream (XOR-masked application/octet-stream)
// ---------------------------------------------------------------------------
app.post('/api/x/open', (req: Request, res: Response) => {
  const videoId = sanitizeVideoId(String(req.body?.videoId || ''));
  const rawMode = String(req.body?.mode || 'v');
  const mode: StreamMode = rawMode === 'mp3' ? 'mp3' : rawMode === 'a' ? 'a' : 'v';
  if (!videoId) {
    res.status(400).json({ error: 'מזהה סרטון לא תקין' });
    return;
  }

  const key = `${videoId}_${mode}`;
  const cachePath = getCachePath(videoId, mode);

  // If already cached on disk, bind a lightweight ready session immediately
  if (isFileReady(cachePath)) {
    const sid = crypto.randomBytes(12).toString('base64url');
    const session: StreamSession = {
      sid,
      key,
      videoId,
      mode,
      status: 'ready',
      chunks: [],
      totalBytes: fs.statSync(cachePath).size,
      listeners: new Set(),
    };
    sessionsBySid.set(sid, session);
    res.json({ sid, status: 'ready' });
    return;
  }

  let session = activeByKey.get(key);
  if (!session || session.status === 'error') {
    const sid = crypto.randomBytes(12).toString('base64url');
    session = {
      sid,
      key,
      videoId,
      mode,
      status: 'starting',
      chunks: [],
      totalBytes: 0,
      listeners: new Set(),
    };
    sessionsBySid.set(sid, session);
    activeByKey.set(key, session);
    runStreamingSession(session);
  }

  res.json({
    sid: session.sid,
    status: session.status,
    error: session.error,
  });
});

app.get('/api/x/s/:sid', (req: Request, res: Response) => {
  const sid = String(req.params.sid || '');
  const session = sessionsBySid.get(sid);
  if (!session) {
    res.status(404).send('Session not found');
    return;
  }

  const cachePath = getCachePath(session.videoId, session.mode);
  if (isFileReady(cachePath)) {
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    const rs = fs.createReadStream(cachePath);
    rs.on('data', (chunk: string | Buffer) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      res.write(xorMaskBuffer(buf));
    });
    rs.on('end', () => res.end());
    rs.on('error', () => res.end());
    return;
  }

  if (session.status === 'error') {
    res.status(502).json({ error: session.error || 'Stream unavailable' });
    return;
  }

  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  // Flush any already-arrived chunks right away
  for (const chunk of session.chunks) {
    res.write(xorMaskBuffer(chunk));
  }

  if (session.status === 'ready') {
    res.end();
    return;
  }

  const listener = (chunk: Buffer | null, err?: string) => {
    if (err) {
      if (!res.headersSent) {
        res.status(502).end();
      } else {
        res.destroy();
      }
      return;
    }
    if (chunk === null) {
      res.end();
      return;
    }
    if (!res.writableEnded) {
      res.write(xorMaskBuffer(chunk));
    }
  };

  session.listeners.add(listener);
  req.on('close', () => {
    session.listeners.delete(listener);
  });
});

// ---------------------------------------------------------------------------
// API 8: Chrome Extension Health Check & Dynamic ZIP Installer
// ---------------------------------------------------------------------------
app.get('/api/ext/ping', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    verifiedProxies: verifiedYtProxies.length,
    liveProxies: tcpLiveProxies.length,
  });
});

app.get('/api/ext/bundle.zip', (req: Request, res: Response) => {
  try {
    const requested = String(req.query.serverUrl || '').trim();
    const masked = req.query.masked === '1';
    const fallbackOrigin = `${req.protocol}://${req.get('host')}`;
    let serverUrl = fallbackOrigin;
    if (requested) {
      try {
        const parsed = new URL(requested);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          serverUrl = parsed.origin;
        }
      } catch {
        // fallback to request origin
      }
    }

    const zipBuf = buildExtensionZip(serverUrl);
    if (masked) {
      const maskedBuf = xorMaskBuffer(zipBuf);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Length', String(maskedBuf.length));
      res.send(maskedBuf);
      return;
    }

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="mytube-chrome-extension.zip"'
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Length', String(zipBuf.length));
    res.send(zipBuf);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'שגיאה בבניית חבילת התוסף' });
  }
});

async function startServer() {
  if (process.env.NODE_ENV === 'production') {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on port ${PORT}`);
    // Defer heavy binary/proxy warmup so Vite & initial health checks respond immediately
    setTimeout(() => {
      ensureYtDlp()
        .then(() => refreshVerifiedProxies())
        .catch(() => {});
    }, 5000);
    setInterval(() => {
      if (verifiedYtProxies.length < 3) {
        refreshVerifiedProxies(true).catch(() => {});
      }
    }, 3 * 60 * 1000);
  });
}

startServer();

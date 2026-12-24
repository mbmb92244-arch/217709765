import React, { useState, useEffect, useRef } from 'react';
import {
  Download,
  Music,
  RotateCcw,
  Loader2,
  AlertCircle,
  ThumbsUp,
  MessageSquare,
  Play,
  Globe,
  Shield,
} from 'lucide-react';
import { YTVideo, YTComment } from '../types';
import { fetchWatchMeta } from '../lib/youtubeApi';
import { MaskedImg, unmaskBytes } from './MaskedImg';

interface WatchViewProps {
  video: YTVideo;
  upNext: YTVideo[];
  onSelectVideo: (video: YTVideo) => void;
  onOpenChannel: (channelId: string) => void;
}

type PlayerMode = 'proxy-video' | 'proxy-audio' | 'embed';

export const WatchView: React.FC<WatchViewProps> = ({
  video,
  upNext,
  onSelectVideo,
  onOpenChannel,
}) => {
  const [playerMode, setPlayerMode] = useState<PlayerMode>('proxy-video');
  const [status, setStatus] = useState<'downloading' | 'ready' | 'error'>('downloading');
  const [stepText, setStepText] = useState('מתחבר לשרת הזרמה מהיר...');
  const [streamError, setStreamError] = useState('');
  const [comments, setComments] = useState<YTComment[]>([]);
  const [relatedVideos, setRelatedVideos] = useState<YTVideo[]>(upNext);
  const [loadingMeta, setLoadingMeta] = useState(false);
  const [autoNext, setAutoNext] = useState(true);
  const [retryNonce, setRetryNonce] = useState(0);
  const [resolvedTitle, setResolvedTitle] = useState(video.title);
  const [resolvedAuthor, setResolvedAuthor] = useState(video.channelTitle);
  const [downloadingKind, setDownloadingKind] = useState<'v' | 'mp3' | null>(null);
  const [downloadNotice, setDownloadNotice] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const modeCode: 'v' | 'a' = playerMode === 'proxy-audio' ? 'a' : 'v';

  useEffect(() => {
    setRelatedVideos(upNext);
  }, [upNext]);

  useEffect(() => {
    setResolvedTitle(video.title);
    setResolvedAuthor(video.channelTitle);
  }, [video.id, video.title, video.channelTitle]);

  // Progressive MSE streaming of XOR-masked application/octet-stream chunks
  useEffect(() => {
    if (playerMode === 'embed') return;

    const mediaEl = modeCode === 'a' ? audioRef.current : videoRef.current;
    if (!mediaEl) return;

    let cancelled = false;
    const abortCtrl = new AbortController();
    let objectUrl: string | null = null;
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;

    const cleanupMedia = () => {
      abortCtrl.abort();
      if (reader) {
        reader.cancel().catch(() => {});
        reader = null;
      }
      if (mediaEl) {
        mediaEl.pause();
        mediaEl.removeAttribute('src');
        mediaEl.load();
      }
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = null;
      }
    };

    const startStream = async () => {
      setStatus('downloading');
      setStreamError('');
      setStepText(
        modeCode === 'a' ? 'טוען זרם שמע ישירות מהשרת...' : 'מתחבר לזרם הווידאו בשרת...'
      );

      try {
        const openRes = await fetch('/api/x/open', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ videoId: video.id, mode: modeCode }),
          signal: abortCtrl.signal,
        });
        const openData = await openRes.json();
        if (!openRes.ok || !openData?.sid) {
          throw new Error(openData?.error || 'שגיאה בפתיחת הסרטון');
        }
        if (cancelled) return;

        const sid: string = openData.sid;
        setStepText('מקבל נתונים ראשונים מהשרת...');

        const mimeCandidates =
          modeCode === 'a'
            ? ['audio/mp4; codecs="mp4a.40.2"']
            : [
                'video/mp4; codecs="avc1.42E01E, mp4a.40.2"',
                'video/mp4; codecs="avc1.64001F, mp4a.40.2"',
                'video/mp4',
              ];
        const supportedMime =
          typeof MediaSource !== 'undefined'
            ? mimeCandidates.find((m) => MediaSource.isTypeSupported(m))
            : undefined;

        const streamRes = await fetch(`/api/x/s/${sid}`, {
          signal: abortCtrl.signal,
        });
        if (!streamRes.ok || !streamRes.body) {
          let errMsg = 'הזרם אינו זמין כרגע';
          try {
            const errJson = await streamRes.json();
            if (errJson?.error) errMsg = errJson.error;
          } catch {
            // ignore
          }
          throw new Error(errMsg);
        }

        // Fallback to buffered Blob if MSE isn't supported
        if (!supportedMime || typeof MediaSource === 'undefined') {
          const rawBuf = new Uint8Array(await streamRes.arrayBuffer());
          if (cancelled) return;
          unmaskBytes(rawBuf);
          const blob = new Blob([rawBuf], {
            type: modeCode === 'a' ? 'audio/mp4' : 'video/mp4',
          });
          objectUrl = URL.createObjectURL(blob);
          mediaEl.src = objectUrl;
          setStatus('ready');
          mediaEl.play().catch(() => {});
          return;
        }

        const ms = new MediaSource();
        objectUrl = URL.createObjectURL(ms);
        mediaEl.src = objectUrl;

        await new Promise<void>((resolveOpen, rejectOpen) => {
          ms.addEventListener('sourceopen', () => resolveOpen(), { once: true });
          ms.addEventListener('error', () => rejectOpen(new Error('MSE error')), {
            once: true,
          });
        });

        if (cancelled) return;

        const sb = ms.addSourceBuffer(supportedMime);
        const queue: Uint8Array[] = [];
        let streamEnded = false;
        let receivedBytes = 0;
        let markedReady = false;

        const maybeFinish = () => {
          if (
            streamEnded &&
            queue.length === 0 &&
            !sb.updating &&
            ms.readyState === 'open'
          ) {
            try {
              ms.endOfStream();
            } catch {
              // ignore
            }
          }
        };

        const pumpQueue = () => {
          if (cancelled || sb.updating || queue.length === 0 || ms.readyState !== 'open') {
            maybeFinish();
            return;
          }
          const next = queue[0];
          try {
            const concrete = new Uint8Array(next.length);
            concrete.set(next);
            sb.appendBuffer(concrete);
            queue.shift();
          } catch (err: any) {
            if (err?.name === 'QuotaExceededError' && mediaEl.currentTime > 30) {
              try {
                sb.remove(0, mediaEl.currentTime - 25);
              } catch {
                queue.shift();
              }
            } else {
              queue.shift();
            }
          }
        };

        sb.addEventListener('updateend', () => {
          if (!markedReady && receivedBytes >= 32_000) {
            markedReady = true;
            setStatus('ready');
            mediaEl.play().catch(() => {});
          }
          pumpQueue();
        });

        reader = streamRes.body.getReader();
        while (!cancelled) {
          const { value, done } = await reader.read();
          if (done) {
            streamEnded = true;
            maybeFinish();
            break;
          }
          if (value && value.length > 0) {
            unmaskBytes(value);
            receivedBytes += value.length;
            queue.push(value);
            pumpQueue();
          }
        }

        if (!cancelled && receivedBytes < 10_000) {
          throw new Error('לא התקבלו נתוני וידאו מהשרת');
        }
        if (!cancelled && !markedReady) {
          setStatus('ready');
          mediaEl.play().catch(() => {});
        }
      } catch (err: any) {
        if (cancelled || err?.name === 'AbortError') return;
        setStatus('error');
        setStreamError(err?.message || 'שגיאה בטעינת הסרטון');
        setStepText('לא הצלחנו לפתוח זרם לסרטון זה כרגע. לחץ "נסה שוב" או עבור לנגן הישיר.');
      }
    };

    startStream();

    return () => {
      cancelled = true;
      cleanupMedia();
    };
  }, [video.id, playerMode, modeCode, retryNonce]);

  // Fetch comments & related videos directly from server Innertube
  useEffect(() => {
    let active = true;
    setLoadingMeta(true);
    fetchWatchMeta(video.id)
      .then((meta) => {
        if (!active) return;
        if (meta.title) setResolvedTitle(meta.title);
        if (meta.authorName) setResolvedAuthor(meta.authorName);
        if (meta.comments) setComments(meta.comments);
        if (meta.related && meta.related.length > 0) {
          setRelatedVideos(meta.related);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingMeta(false);
      });
    return () => {
      active = false;
    };
  }, [video.id]);

  const handleRetry = () => {
    setRetryNonce((n) => n + 1);
  };

  const handleEnded = () => {
    if (autoNext && relatedVideos.length > 0) {
      onSelectVideo(relatedVideos[0]);
    }
  };

  const handleSafeDownload = async (dlMode: 'v' | 'mp3') => {
    if (downloadingKind) return;
    setDownloadingKind(dlMode);
    setDownloadNotice('');
    try {
      const openRes = await fetch('/api/x/open', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoId: video.id, mode: dlMode }),
      });
      const openData = await openRes.json();
      if (!openRes.ok || !openData?.sid) {
        throw new Error(openData?.error || 'download open failed');
      }

      const res = await fetch(`/api/x/s/${openData.sid}`);
      if (!res.ok) throw new Error('download stream failed');
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length < 5_000) throw new Error('empty download');
      unmaskBytes(bytes);

      const ext = dlMode === 'mp3' ? 'mp3' : 'mp4';
      const blob = new Blob([bytes], {
        type: dlMode === 'mp3' ? 'audio/mpeg' : 'video/mp4',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const safeName = resolvedTitle.replace(/[\\/*?:"<>|]/g, '').trim() || video.id;
      a.download = `${safeName}.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch {
      setDownloadNotice('ההורדה נכשלה כרגע, נסה שוב בעוד רגע.');
      setTimeout(() => setDownloadNotice(''), 4000);
    } finally {
      setDownloadingKind(null);
    }
  };

  return (
    <div className="max-w-[1440px] mx-auto px-4 py-5 grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* Main Column */}
      <div className="lg:col-span-8 space-y-4">
        {/* Player Mode Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[#181818] border border-neutral-800 rounded-xl px-3 py-2 text-xs">
          <div className="flex items-center gap-1 bg-[#0f0f0f] p-1 rounded-lg border border-neutral-800">
            <button
              type="button"
              onClick={() => setPlayerMode('proxy-video')}
              className={`px-3 py-1.5 rounded-md font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                playerMode === 'proxy-video'
                  ? 'bg-red-600 text-white'
                  : 'text-neutral-400 hover:text-white'
              }`}
            >
              <Shield className="w-3.5 h-3.5" />
              <span>צפייה מוצפנת (עוקף חסימה)</span>
            </button>

            <button
              type="button"
              onClick={() => setPlayerMode('proxy-audio')}
              className={`px-3 py-1.5 rounded-md font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                playerMode === 'proxy-audio'
                  ? 'bg-red-600 text-white'
                  : 'text-neutral-400 hover:text-white'
              }`}
            >
              <Music className="w-3.5 h-3.5" />
              <span>שמע בלבד</span>
            </button>

            <button
              type="button"
              onClick={() => setPlayerMode('embed')}
              className={`px-3 py-1.5 rounded-md font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap ${
                playerMode === 'embed'
                  ? 'bg-red-600 text-white'
                  : 'text-neutral-400 hover:text-white'
              }`}
            >
              <Globe className="w-3.5 h-3.5" />
              <span>נגן יוטיוב ישיר</span>
            </button>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => handleSafeDownload('v')}
              disabled={downloadingKind !== null}
              className="px-3 py-1.5 bg-neutral-800 hover:bg-neutral-700 disabled:opacity-60 text-neutral-100 rounded-lg font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              {downloadingKind === 'v' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>{downloadingKind === 'v' ? 'מוריד MP4...' : 'הורד MP4'}</span>
            </button>

            <button
              type="button"
              onClick={() => handleSafeDownload('mp3')}
              disabled={downloadingKind !== null}
              className="px-3 py-1.5 bg-neutral-800 hover:bg-neutral-700 disabled:opacity-60 text-neutral-100 rounded-lg font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              {downloadingKind === 'mp3' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Music className="w-3.5 h-3.5" />
              )}
              <span>{downloadingKind === 'mp3' ? 'מכין MP3...' : 'הורד MP3'}</span>
            </button>

            {downloadNotice && (
              <span className="text-[11px] text-red-400 font-medium">{downloadNotice}</span>
            )}
          </div>
        </div>

        {/* 16:9 Player Box */}
        <div className="relative aspect-video w-full rounded-2xl overflow-hidden bg-black border border-neutral-800">
          {playerMode === 'embed' ? (
            <iframe
              key={`embed-${video.id}`}
              src={`https://www.youtube-nocookie.com/embed/${video.id}?autoplay=1&rel=0`}
              title={resolvedTitle}
              className="w-full h-full border-0"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
            />
          ) : (
            <>
              {/* Always-mounted Video / Audio element for MSE */}
              {playerMode === 'proxy-video' && (
                <video
                  ref={videoRef}
                  controls
                  autoPlay
                  playsInline
                  onEnded={handleEnded}
                  className="w-full h-full object-contain bg-black"
                />
              )}

              {playerMode === 'proxy-audio' && (
                <div className="w-full h-full flex flex-col items-center justify-center p-6 bg-gradient-to-b from-neutral-900 to-black space-y-5">
                  <MaskedImg
                    src={video.thumbnailUrl}
                    alt={resolvedTitle}
                    className="w-40 h-40 sm:w-48 sm:h-48 object-cover rounded-xl shadow-2xl border border-neutral-800"
                  />
                  <audio
                    ref={audioRef}
                    controls
                    autoPlay
                    onEnded={handleEnded}
                    className="w-full max-w-md"
                  />
                </div>
              )}

              {status === 'downloading' && (
                <div className="absolute inset-0 z-10 bg-neutral-950/90 flex flex-col items-center justify-center p-6 text-center space-y-4">
                  {video.thumbnailUrl && (
                    <MaskedImg
                      src={video.thumbnailUrl}
                      alt=""
                      className="absolute inset-0 w-full h-full object-cover opacity-20 blur-sm pointer-events-none"
                    />
                  )}
                  <div className="relative z-10 flex flex-col items-center space-y-3 max-w-sm w-full">
                    <Loader2 className="w-10 h-10 text-red-500 animate-spin" />
                    <div className="text-sm font-bold text-white">{stepText}</div>
                    <p className="text-xs text-neutral-400">
                      הצפייה תתחיל מיד עם הגעת הנתונים הראשונים
                    </p>
                  </div>
                </div>
              )}

              {status === 'error' && (
                <div className="absolute inset-0 z-20 bg-neutral-950 flex flex-col items-center justify-center p-6 text-center space-y-4">
                  <AlertCircle className="w-10 h-10 text-red-500" />
                  <div className="space-y-1 max-w-md">
                    <h3 className="text-base font-bold text-white">לא הצלחנו לטעון את הזרם כרגע</h3>
                    <p className="text-xs text-neutral-400">{streamError || stepText}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleRetry}
                      className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-bold rounded-lg flex items-center gap-1.5 transition-colors"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>נסה שוב</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPlayerMode('embed')}
                      className="px-4 py-2 bg-neutral-800 hover:bg-neutral-700 text-neutral-200 text-xs font-semibold rounded-lg"
                    >
                      נסה נגן ישיר
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        {/* Title & Channel Strip */}
        <div className="space-y-3">
          <h1 className="text-xl sm:text-2xl font-bold text-white leading-snug">
            {resolvedTitle}
          </h1>

          <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-neutral-800">
            <button
              type="button"
              onClick={() => video.channelId && onOpenChannel(video.channelId)}
              className="flex items-center gap-3 text-right group"
            >
              {video.channelAvatar ? (
                <MaskedImg
                  src={video.channelAvatar}
                  alt={resolvedAuthor}
                  className="w-10 h-10 rounded-full object-cover border border-neutral-700 shrink-0"
                />
              ) : (
                <div className="w-10 h-10 rounded-full bg-neutral-800 text-white font-bold flex items-center justify-center shrink-0 border border-neutral-700">
                  {(resolvedAuthor || 'Y')[0]}
                </div>
              )}
              <div>
                <div className="text-sm font-bold text-white group-hover:text-red-400 transition-colors">
                  {resolvedAuthor || 'ערוץ YouTube'}
                </div>
                {video.publishedText && (
                  <div className="text-xs text-neutral-400">{video.publishedText}</div>
                )}
              </div>
            </button>

            {video.viewText && (
              <div className="text-xs text-neutral-300 tabular-nums">{video.viewText}</div>
            )}
          </div>
        </div>

        {/* Comments Section */}
        <section className="pt-2 space-y-4">
          <div className="flex items-center gap-2 text-base font-bold text-white">
            <MessageSquare className="w-4 h-4 text-neutral-400" />
            <span>תגובות</span>
          </div>

          {loadingMeta ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="flex gap-3 animate-pulse">
                  <div className="w-9 h-9 rounded-full bg-neutral-800 shrink-0" />
                  <div className="flex-1 space-y-2">
                    <div className="h-3 bg-neutral-800 rounded w-32" />
                    <div className="h-3 bg-neutral-800 rounded w-3/4" />
                  </div>
                </div>
              ))}
            </div>
          ) : comments.length === 0 ? (
            <p className="text-xs text-neutral-500">אין תגובות זמינות לסרטון זה.</p>
          ) : (
            <div className="space-y-4">
              {comments.map((c) => (
                <div key={c.id} className="flex gap-3">
                  {c.authorAvatar ? (
                    <MaskedImg
                      src={c.authorAvatar}
                      alt={c.authorName}
                      className="w-9 h-9 rounded-full object-cover shrink-0 bg-neutral-800"
                    />
                  ) : (
                    <div className="w-9 h-9 rounded-full bg-neutral-800 text-xs font-bold flex items-center justify-center shrink-0">
                      {c.authorName[0]}
                    </div>
                  )}
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-neutral-200">{c.authorName}</span>
                      {c.publishedAt && (
                        <span className="text-neutral-500">{c.publishedAt}</span>
                      )}
                    </div>
                    <p className="text-xs text-neutral-300 whitespace-pre-line leading-relaxed">
                      {c.text}
                    </p>
                    {c.likeCount && c.likeCount !== '0' && (
                      <div className="flex items-center gap-1 text-[11px] text-neutral-500 tabular-nums">
                        <ThumbsUp className="w-3 h-3" />
                        <span>{c.likeCount}</span>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Sidebar Column: Up Next */}
      <aside className="lg:col-span-4 space-y-3">
        <div className="flex items-center justify-between pb-2 border-b border-neutral-800">
          <h2 className="text-sm font-bold text-white">הבא בתור</h2>
          <label className="flex items-center gap-2 text-xs text-neutral-400 cursor-pointer">
            <span>ניגון רציף</span>
            <input
              type="checkbox"
              checked={autoNext}
              onChange={(e) => setAutoNext(e.target.checked)}
              className="accent-red-600 rounded"
            />
          </label>
        </div>

        <div className="space-y-2.5">
          {relatedVideos.length === 0 ? (
            <p className="text-xs text-neutral-500">אין סרטונים נוספים ברשימה זו.</p>
          ) : (
            relatedVideos.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectVideo(item)}
                className="w-full flex gap-3 p-1.5 rounded-xl hover:bg-neutral-900 transition-colors text-right group"
              >
                <div className="relative w-40 aspect-video rounded-lg overflow-hidden bg-neutral-900 shrink-0">
                  {item.thumbnailUrl ? (
                    <MaskedImg
                      src={item.thumbnailUrl}
                      alt={item.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center bg-neutral-800">
                      <Play className="w-5 h-5 text-red-500" />
                    </div>
                  )}
                  {item.duration && (
                    <span className="absolute bottom-1 left-1 px-1 py-0.5 rounded bg-black/85 text-[10px] font-mono tabular-nums text-white">
                      {item.duration}
                    </span>
                  )}
                </div>

                <div className="flex-1 min-w-0 space-y-1">
                  <div className="text-xs font-semibold text-neutral-100 line-clamp-2 group-hover:text-white leading-snug">
                    {item.title}
                  </div>
                  <div className="text-[11px] text-neutral-400 truncate">
                    {item.channelTitle}
                  </div>
                  {item.viewText && (
                    <div className="text-[11px] text-neutral-500 tabular-nums">
                      {item.viewText}
                    </div>
                  )}
                </div>
              </button>
            ))
          )}
        </div>
      </aside>
    </div>
  );
};

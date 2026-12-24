import React, { useState } from 'react';
import { Download, CheckCircle2, AlertCircle, Loader2, ExternalLink } from 'lucide-react';
import { unmaskBytes } from './MaskedImg';

export const ExtensionView: React.FC = () => {
  const defaultOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const [serverUrl, setServerUrl] = useState(defaultOrigin);
  const [testing, setTesting] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadStatus, setDownloadStatus] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  const handleTestConnection = async () => {
    const clean = serverUrl.trim().replace(/\/+$/, '');
    if (!clean) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await fetch(`${clean}/api/ext/ping`, { cache: 'no-store' });
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (res.status === 404) {
        setTestResult({
          ok: false,
          message: 'השרת החזיר 404 — ודא שפרסת את הגרסה האחרונה (למשל ב־Render) והדבקת את כתובת השרת המלאה.',
        });
        return;
      }
      if (!ct.includes('application/json')) {
        setTestResult({
          ok: false,
          message: 'הכתובת הזו חסומה בהתחברות (תצוגת ais-dev). הדבק כאן את כתובת השרת החיצוני שלך (למשל onrender.com).',
        });
        return;
      }
      const data = await res.json();
      if (res.ok && data?.ok) {
        setTestResult({
          ok: true,
          message: 'החיבור לשרת תקין וזמין לתוסף.',
        });
      } else {
        setTestResult({
          ok: false,
          message: 'השרת החזיר תשובה לא תקינה.',
        });
      }
    } catch {
      setTestResult({
        ok: false,
        message: 'לא הצלחנו ליצור קשר עם כתובת השרת שהוזנה.',
      });
    } finally {
      setTesting(false);
    }
  };

  const targetServerUrl = serverUrl.trim().replace(/\/+$/, '') || defaultOrigin;

  const handleDownloadZip = async () => {
    if (downloading) return;
    setDownloading(true);
    setDownloadStatus(null);
    try {
      const url = `/api/ext/bundle.zip?masked=1&serverUrl=${encodeURIComponent(targetServerUrl)}`;
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      unmaskBytes(bytes);

      // Verify valid ZIP signature ("PK\x03\x04") before triggering browser save
      if (
        bytes.length < 100 ||
        bytes[0] !== 0x50 ||
        bytes[1] !== 0x4b ||
        bytes[2] !== 0x03 ||
        bytes[3] !== 0x04
      ) {
        throw new Error('הקובץ שהתקבל אינו ארכיון ZIP תקין');
      }

      const blob = new Blob([bytes], { type: 'application/zip' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = 'mytube-chrome-extension.zip';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);

      setDownloadStatus({
        ok: true,
        message: 'קובץ ה־ZIP הורד ואומת בהצלחה.',
      });
    } catch (err: any) {
      setDownloadStatus({
        ok: false,
        message: err?.message || 'שגיאה בהורדת חבילת התוסף.',
      });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto p-4 sm:p-6 space-y-8">
      <header className="pb-6 border-b border-neutral-800 space-y-2">
        <h1 className="text-2xl sm:text-3xl font-extrabold text-white">
          תוסף Chrome לניגון והורדה ישירה
        </h1>
        <p className="text-sm text-neutral-400 max-w-2xl leading-relaxed">
          התוסף משתלב אוטומטית בדפי YouTube, בתוצאות החיפוש של Google ובדפי חסימה, ומאפשר צפייה והורדה של קובצי MP4 ו־MP3 דרך השרת המרוחק בלי לצאת מהדף.
        </p>
      </header>

      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left / Main Configuration & Download */}
        <div className="lg:col-span-7 bg-[#161616] border border-neutral-800 rounded-xl p-6 space-y-5">
          <div className="space-y-1.5">
            <h2 className="text-base font-bold text-white">הורדת חבילת התוסף המוכנה</h2>
            <p className="text-xs text-neutral-400">
              כתובת השרת המרוחק שלך מוטמעת אוטומטית בתוך הקובץ, כך שאין צורך לערוך קוד ידנית.
            </p>
          </div>

          <div className="space-y-2">
            <label
              htmlFor="ext-server-url"
              className="block text-xs font-semibold text-neutral-300"
            >
              כתובת השרת לחיבור התוסף
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="ext-server-url"
                type="url"
                dir="ltr"
                value={serverUrl}
                onChange={(e) => setServerUrl(e.target.value)}
                className="flex-1 bg-[#0f0f0f] border border-neutral-800 focus:border-neutral-500 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none"
                placeholder="https://..."
              />
              <button
                type="button"
                onClick={handleTestConnection}
                disabled={testing}
                className="px-4 py-2 bg-neutral-800 hover:bg-neutral-700 disabled:opacity-60 text-neutral-100 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 flex items-center justify-center gap-1.5"
              >
                {testing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>בדוק חיבור</span>
              </button>
            </div>

            {serverUrl.includes('ais-dev-') && (
              <div className="p-3 rounded-lg bg-amber-950/50 border border-amber-800/70 text-amber-200 text-xs leading-relaxed">
                שים לב: כתובת <code className="font-mono" dir="ltr">ais-dev-</code> עובדת רק בתוך תצוגת הפיתוח כאן ואינה נגישה לתוסף Chrome. אחרי שתעלה את הפרויקט ל־<strong>Render</strong>, פתח את הכתובת שתקבל (<code className="font-mono" dir="ltr">https://...onrender.com</code>) או הדבק אותה כאן, ואז הורד את ה־ZIP.
              </div>
            )}

            {testResult && (
              <div
                className={`flex items-center gap-2 text-xs pt-1 ${
                  testResult.ok ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {testResult.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span>{testResult.message}</span>
              </div>
            )}
          </div>

          <div className="pt-2 space-y-2">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleDownloadZip}
                disabled={downloading}
                className="px-5 py-2.5 bg-red-600 hover:bg-red-500 disabled:opacity-60 text-white text-sm font-bold rounded-lg transition-colors inline-flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                {downloading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                <span>{downloading ? 'מכין קובץ ZIP...' : 'הורד תוסף כרום (ZIP)'}</span>
              </button>

              <span className="text-xs text-neutral-500 tabular-nums">
                גרסה 1.2.0 · Manifest V3
              </span>
            </div>

            {downloadStatus && (
              <div
                className={`flex items-center gap-2 text-xs ${
                  downloadStatus.ok ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {downloadStatus.ok ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0" />
                )}
                <span>{downloadStatus.message}</span>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Installation Steps */}
        <div className="lg:col-span-5 bg-[#161616] border border-neutral-800 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-bold text-white">איך מתקינים ב־Chrome</h2>

          <ol className="space-y-4 text-xs text-neutral-300 leading-relaxed">
            <li className="flex gap-3">
              <span className="font-mono tabular-nums font-bold text-red-500 shrink-0">01.</span>
              <span>
                הורד את קובץ ה־ZIP וחלץ אותו לתיקייה במחשב (לחיצה ימנית -&gt; חלץ הכל).
              </span>
            </li>
            <li className="flex gap-3">
              <span className="font-mono tabular-nums font-bold text-red-500 shrink-0">02.</span>
              <span>
                הדבק בשורת הכתובת בדפדפן את הכתובת{' '}
                <code className="px-1.5 py-0.5 rounded bg-neutral-900 text-neutral-200 font-mono">
                  chrome://extensions
                </code>{' '}
                והפעל בצד את <strong>מצב מפתחים (Developer mode)</strong>.
              </span>
            </li>
            <li className="flex gap-3">
              <span className="font-mono tabular-nums font-bold text-red-500 shrink-0">03.</span>
              <span>
                לחץ על <strong>טעינת פריט לא ארוז (Load unpacked)</strong> ובחר את התיקייה שחילצת.
              </span>
            </li>
          </ol>

          <div className="pt-3 border-t border-neutral-800 text-xs text-neutral-400">
            טיפ: מומלץ להוריד את התוסף מתוך כתובת השרת הקבועה שלך (למשל ב־Render) כדי שיוטמע בקובץ אוטומטית וימשיך להתחבר תמיד.
          </div>
        </div>
      </section>

      {/* Capabilities Summary (Flat unboxed layout) */}
      <section className="pt-2 border-t border-neutral-800 grid grid-cols-1 sm:grid-cols-3 gap-6">
        <div className="space-y-1.5">
          <h3 className="text-sm font-bold text-white">ניגון בתוך יוטיוב וגוגל</h3>
          <p className="text-xs text-neutral-400 leading-relaxed">
            כפתורי פעולה אוטומטיים על סרטונים בדפי YouTube ובתוצאות החיפוש של Google פותחים נגן צף ישירות על גבי הדף.
          </p>
        </div>

        <div className="space-y-1.5">
          <h3 className="text-sm font-bold text-white">הורדת MP4 וגם MP3</h3>
          <p className="text-xs text-neutral-400 leading-relaxed">
            הורדה ישירה של וידאו (MP4) או המרה מיידית לשמע (MP3) דרך מנהרה מוצפנת שעוקפת חסימות הורדה.
          </p>
        </div>

        <div className="space-y-1.5">
          <h3 className="text-sm font-bold text-white">עבודה אוטומטית בדף חסימה</h3>
          <p className="text-xs text-neutral-400 leading-relaxed">
            זיהוי ברקע בעת כניסה לדף חסימה עם קישור סרטון ופתיחה מהירה של הצפייה וההורדה בלחיצה אחת או אוטומטית.
          </p>
        </div>
      </section>

      <div className="flex items-center gap-2 text-xs text-neutral-500">
        <ExternalLink className="w-3.5 h-3.5" />
        <span>ניתן לעדכן בכל רגע את כתובת השרת או לכבות פתיחה אוטומטית מתוך חלונית התוסף בסרגל Chrome.</span>
      </div>
    </div>
  );
};

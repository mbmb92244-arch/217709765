import React, { useState, useEffect, useCallback } from 'react';
import { User } from 'firebase/auth';
import { Tv, History as HistoryIcon, Trash2, AlertCircle, ExternalLink } from 'lucide-react';
import {
  initAuth,
  googleSignIn,
  logout,
  clearAccessToken,
} from './lib/firebaseAuth';
import {
  browseCategory,
  fetchSubscriptions,
  fetchSubscriptionFeed,
  fetchMyLikedVideos,
  fetchMyPlaylists,
  searchYouTube,
  fetchWatchMeta,
  extractYouTubeId,
  AuthRequiredError,
  ApiDisabledError,
} from './lib/youtubeApi';
import { ViewTab, YTVideo, YTChannel, YTPlaylist } from './types';
import { TopBar } from './components/TopBar';
import { Sidebar } from './components/Sidebar';
import { VideoCard } from './components/VideoCard';
import { WatchView } from './components/WatchView';
import { ChannelView } from './components/ChannelView';
import { PlaylistsView } from './components/PlaylistsView';
import { ExtensionView } from './components/ExtensionView';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import { MaskedImg } from './components/MaskedImg';

const WATCH_HISTORY_KEY = 'mytube_watch_history_v1';

const HOME_FILTERS = [
  { id: 'all', label: 'הכל' },
  { id: 'trending', label: 'חם בישראל' },
  { id: 'jewish_music', label: 'מוזיקה יהודית' },
  { id: 'music', label: 'מוזיקה' },
  { id: 'torah', label: 'שיעורים והרצאות' },
  { id: 'news', label: 'חדשות' },
  { id: 'tech', label: 'טכנולוגיה' },
];

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [hasToken, setHasToken] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [apiDisabledNotice, setApiDisabledNotice] = useState(false);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [activeTab, setActiveTab] = useState<ViewTab>('home');
  const [homeFilter, setHomeFilter] = useState('all');

  const [homeVideos, setHomeVideos] = useState<YTVideo[]>([]);
  const [subscriptions, setSubscriptions] = useState<YTChannel[]>([]);
  const [likedVideos, setLikedVideos] = useState<YTVideo[]>([]);
  const [playlists, setPlaylists] = useState<YTPlaylist[]>([]);
  const [watchHistory, setWatchHistory] = useState<YTVideo[]>(() => {
    try {
      const raw = localStorage.getItem(WATCH_HISTORY_KEY);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [searchVideos, setSearchVideos] = useState<YTVideo[]>([]);
  const [searchChannels, setSearchChannels] = useState<YTChannel[]>([]);
  const [activeChannelId, setActiveChannelId] = useState<string>('');
  const [watchingVideo, setWatchingVideo] = useState<YTVideo | null>(null);
  const [upNextList, setUpNextList] = useState<YTVideo[]>([]);

  const [loadingFeed, setLoadingFeed] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);

  // Auth listener
  useEffect(() => {
    const unsub = initAuth(
      (authUser) => {
        setUser(authUser);
        setHasToken(true);
      },
      (authUser) => {
        setUser(authUser);
        setHasToken(false);
      }
    );
    return () => unsub();
  }, []);

  // Load initial Home feed immediately on mount via remote Google Cloud server
  const loadHomeFeed = useCallback(
    async (category = 'all', currentSubs: YTChannel[] = []) => {
      setLoadingFeed(true);
      setApiError(null);
      try {
        const baseVideos = await browseCategory(category);

        let subFeed: YTVideo[] = [];
        if (category === 'all' && currentSubs.length > 0) {
          subFeed = await fetchSubscriptionFeed(currentSubs.map((s) => s.id)).catch(
            () => []
          );
        }

        const seen = new Set<string>();
        const merged: YTVideo[] = [];
        for (const v of [...subFeed, ...baseVideos]) {
          if (v.id && !seen.has(v.id)) {
            seen.add(v.id);
            merged.push(v);
          }
        }
        setHomeVideos(merged);
      } catch (err: any) {
        setApiError(err?.message || 'שגיאה בטעינת הפיד');
      } finally {
        setLoadingFeed(false);
      }
    },
    []
  );

  useEffect(() => {
    loadHomeFeed('all');
  }, [loadHomeFeed]);

  const handleAccountError = useCallback((err: unknown) => {
    if (err instanceof AuthRequiredError) {
      clearAccessToken();
      setHasToken(false);
      setAuthNotice(err.message);
      return;
    }
    if (err instanceof ApiDisabledError) {
      setApiDisabledNotice(true);
      return;
    }
    const msg = err instanceof Error ? err.message : 'שגיאה בגישה לנתוני החשבון';
    setApiError(msg);
  }, []);

  const syncGoogleAccount = useCallback(async () => {
    setApiDisabledNotice(false);
    try {
      const subs = await fetchSubscriptions();
      setSubscriptions(subs);
      await loadHomeFeed('all', subs);
    } catch (err) {
      handleAccountError(err);
    }
  }, [handleAccountError, loadHomeFeed]);

  const handleLogin = async () => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    setApiError(null);
    try {
      const res = await googleSignIn();
      setUser(res.user);
      setHasToken(true);
      await syncGoogleAccount();
    } catch (err: any) {
      setAuthNotice(err?.message || 'ההתחברות לחשבון Google נכשלה או בוטלה');
    } finally {
      setIsLoggingIn(false);
    }
  };

  const handleLogout = async () => {
    await logout();
    setUser(null);
    setHasToken(false);
    setSubscriptions([]);
    setLikedVideos([]);
    setPlaylists([]);
    setApiDisabledNotice(false);
    loadHomeFeed(homeFilter);
  };

  const handleSelectHomeFilter = async (filterId: string) => {
    setHomeFilter(filterId);
    await loadHomeFeed(filterId, subscriptions);
  };

  const handleSelectTab = async (tab: ViewTab) => {
    setActiveTab(tab);
    setApiError(null);

    if (tab === 'home') {
      if (homeVideos.length === 0) await loadHomeFeed(homeFilter, subscriptions);
      return;
    }

    if (tab === 'history' || tab === 'extension') return;

    if (!hasToken) {
      setAuthNotice('כדי לצפות במנויים, פלייליסטים ולייקים יש להתחבר לחשבון Google.');
      return;
    }

    try {
      if (tab === 'liked' && likedVideos.length === 0) {
        setLoadingFeed(true);
        setLikedVideos(await fetchMyLikedVideos());
      } else if (tab === 'playlists' && playlists.length === 0) {
        setLoadingFeed(true);
        setPlaylists(await fetchMyPlaylists());
      } else if (tab === 'subscriptions' && subscriptions.length === 0) {
        setLoadingFeed(true);
        setSubscriptions(await fetchSubscriptions());
      }
    } catch (err) {
      handleAccountError(err);
    } finally {
      setLoadingFeed(false);
    }
  };

  const recordHistory = (video: YTVideo) => {
    setWatchHistory((prev) => {
      const next = [video, ...prev.filter((v) => v.id !== video.id)].slice(0, 40);
      try {
        localStorage.setItem(WATCH_HISTORY_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleWatchVideo = (video: YTVideo, sourceList: YTVideo[] = []) => {
    setWatchingVideo(video);
    const pool = sourceList.length > 0 ? sourceList : homeVideos;
    setUpNextList(pool.filter((v) => v.id !== video.id).slice(0, 15));
    setActiveTab('watch');
    recordHistory(video);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSearch = async (rawQuery: string) => {
    setApiError(null);
    setAuthNotice(null);

    const directId = extractYouTubeId(rawQuery);
    if (directId) {
      setLoadingFeed(true);
      try {
        const meta = await fetchWatchMeta(directId);
        handleWatchVideo(
          {
            id: directId,
            title: meta.title,
            channelId: '',
            channelTitle: meta.authorName || 'YouTube',
            thumbnailUrl: meta.thumbnailUrl,
          },
          meta.related || homeVideos
        );
      } catch {
        handleWatchVideo({
          id: directId,
          title: `סרטון (${directId})`,
          channelId: '',
          channelTitle: 'YouTube',
          thumbnailUrl: '',
        });
      } finally {
        setLoadingFeed(false);
      }
      return;
    }

    setSearchQuery(rawQuery);
    setActiveTab('search');
    setLoadingFeed(true);
    try {
      const res = await searchYouTube(rawQuery);
      setSearchVideos(res.videos);
      setSearchChannels(res.channels);
    } catch (err: any) {
      setApiError(err?.message || 'שגיאה בחיפוש ביוטיוב');
    } finally {
      setLoadingFeed(false);
    }
  };

  const handleOpenChannel = (channelId: string) => {
    setActiveChannelId(channelId);
    setActiveTab('channel');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleClearHistory = () => {
    setWatchHistory([]);
    try {
      localStorage.removeItem(WATCH_HISTORY_KEY);
    } catch {
      // ignore
    }
  };

  const requiresSignIn =
    !hasToken &&
    (activeTab === 'subscriptions' || activeTab === 'liked' || activeTab === 'playlists');

  return (
    <div className="min-h-screen bg-[#0f0f0f] text-neutral-100 flex flex-col">
      <TopBar
        user={user}
        hasToken={hasToken}
        isLoggingIn={isLoggingIn}
        onLogin={handleLogin}
        onLogout={handleLogout}
        onSearch={handleSearch}
        onToggleSidebar={() => setSidebarOpen((o) => !o)}
        onGoHome={() => {
          setActiveTab('home');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />

      <div className="flex flex-1 min-w-0">
        {activeTab !== 'watch' && (
          <Sidebar
            activeTab={activeTab}
            isOpen={sidebarOpen}
            subscriptions={subscriptions}
            activeChannelId={activeChannelId}
            onSelectTab={handleSelectTab}
            onSelectChannel={handleOpenChannel}
            onCloseMobile={() => {
              if (window.innerWidth < 1024) setSidebarOpen(false);
            }}
          />
        )}

        <main className="flex-1 min-w-0 pb-16">
          {/* API Disabled Notice (Helpful actionable link if GCP project needs YouTube Data API v3 enabled) */}
          {apiDisabledNotice && (
            <div className="max-w-7xl mx-auto px-4 pt-4">
              <div className="p-3.5 rounded-xl bg-amber-950/50 border border-amber-800/70 text-amber-200 text-xs flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>
                    התחברת לחשבון Google בהצלחה! החיפוש והצפייה פועלים כרגיל, אך כדי לסנכרן מנויים ופלייליסטים אישיים יש להפעיל את YouTube Data API v3 בפרויקט הענן שלך:
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <a
                    href="https://console.cloud.google.com/apis/library/youtube.googleapis.com?project=project-92fcb7f9-079b-456a-8f0"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 bg-amber-400 hover:bg-amber-300 text-black font-bold rounded-lg flex items-center gap-1.5"
                  >
                    <span>הפעל YouTube API</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                  <button
                    type="button"
                    onClick={() => setApiDisabledNotice(false)}
                    className="text-amber-300 hover:text-white px-1"
                  >
                    ✕
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Error Banner */}
          {(apiError || authNotice) && (
            <div className="max-w-7xl mx-auto px-4 pt-4">
              <div className="p-3.5 rounded-xl bg-red-950/50 border border-red-900/70 text-red-200 text-xs flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                  <span>{authNotice || apiError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setApiError(null);
                    setAuthNotice(null);
                  }}
                  className="text-red-300 hover:text-white px-2"
                >
                  ✕
                </button>
              </div>
            </div>
          )}

          {requiresSignIn ? (
            <div className="max-w-xl mx-auto px-4 py-20 text-center space-y-5">
              <Tv className="w-12 h-12 text-red-500 mx-auto" />
              <div className="space-y-2">
                <h2 className="text-xl font-extrabold text-white">
                  התחבר לחשבון Google לצפייה בנתונים האישיים שלך
                </h2>
                <p className="text-sm text-neutral-400">
                  התחברות תאפשר גישה ישירה לערוצים שאליהם אתה מנוי, רשימות השמעה וסרטונים שאהבת.
                </p>
              </div>
              <div className="flex justify-center">
                <GoogleSignInButton
                  onClick={handleLogin}
                  disabled={isLoggingIn}
                  label={isLoggingIn ? 'מתחבר...' : 'התחבר עם Google'}
                />
              </div>
            </div>
          ) : activeTab === 'watch' && watchingVideo ? (
            <WatchView
              video={watchingVideo}
              upNext={upNextList}
              onSelectVideo={(v) => handleWatchVideo(v, upNextList)}
              onOpenChannel={handleOpenChannel}
            />
          ) : activeTab === 'channel' && activeChannelId ? (
            <ChannelView
              channelId={activeChannelId}
              onBack={() => setActiveTab('home')}
              onWatch={handleWatchVideo}
            />
          ) : activeTab === 'extension' ? (
            <ExtensionView />
          ) : activeTab === 'playlists' ? (
            <PlaylistsView
              playlists={playlists}
              loading={loadingFeed}
              onWatch={handleWatchVideo}
              onOpenChannel={handleOpenChannel}
            />
          ) : activeTab === 'subscriptions' ? (
            <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-6">
              <h1 className="text-xl font-extrabold text-white">
                הערוצים שאליהם אתה מנוי ({subscriptions.length})
              </h1>
              {loadingFeed ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 animate-pulse">
                  {[1, 2, 3, 4, 5, 6].map((i) => (
                    <div key={i} className="h-24 rounded-xl bg-neutral-900" />
                  ))}
                </div>
              ) : subscriptions.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <Tv className="w-10 h-10 text-neutral-600 mx-auto" />
                  <p className="text-sm text-neutral-400">לא נמצאו ערוצים במנוי בחשבון זה.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {subscriptions.map((ch) => (
                    <button
                      key={ch.id}
                      type="button"
                      onClick={() => handleOpenChannel(ch.id)}
                      className="flex items-center gap-4 p-4 rounded-xl bg-[#161616] hover:bg-[#1f1f1f] border border-neutral-800/80 text-right transition-colors"
                    >
                      {ch.thumbnailUrl ? (
                        <MaskedImg
                          src={ch.thumbnailUrl}
                          alt={ch.title}
                          className="w-14 h-14 rounded-full object-cover shrink-0 bg-neutral-800"
                        />
                      ) : (
                        <div className="w-14 h-14 rounded-full bg-neutral-800 flex items-center justify-center font-bold text-lg text-white shrink-0">
                          {ch.title[0]}
                        </div>
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <h3 className="text-sm font-bold text-white truncate">{ch.title}</h3>
                        {ch.description && (
                          <p className="text-xs text-neutral-400 line-clamp-2">{ch.description}</p>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : activeTab === 'liked' ? (
            <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-5">
              <h1 className="text-xl font-extrabold text-white">סרטונים שאהבתי</h1>
              {loadingFeed ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 animate-pulse">
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
                    <div key={i} className="aspect-video rounded-xl bg-neutral-900" />
                  ))}
                </div>
              ) : likedVideos.length === 0 ? (
                <p className="text-sm text-neutral-400">לא נמצאו סרטונים שסימנת בלייק.</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                  {likedVideos.map((v) => (
                    <VideoCard
                      key={v.id}
                      video={v}
                      onWatch={(sel) => handleWatchVideo(sel, likedVideos)}
                      onOpenChannel={handleOpenChannel}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : activeTab === 'history' ? (
            <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-5">
              <div className="flex items-center justify-between">
                <h1 className="text-xl font-extrabold text-white">היסטוריית צפייה באתר</h1>
                {watchHistory.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearHistory}
                    className="text-xs text-red-400 hover:text-red-300 flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>נקה היסטוריה</span>
                  </button>
                )}
              </div>
              {watchHistory.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <HistoryIcon className="w-10 h-10 text-neutral-600 mx-auto" />
                  <p className="text-sm text-neutral-400">עדיין לא צפית בסרטונים כאן.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                  {watchHistory.map((v) => (
                    <VideoCard
                      key={v.id}
                      video={v}
                      onWatch={(sel) => handleWatchVideo(sel, watchHistory)}
                      onOpenChannel={handleOpenChannel}
                    />
                  ))}
                </div>
              )}
            </div>
          ) : activeTab === 'search' ? (
            <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-6">
              <h1 className="text-lg font-bold text-white">
                תוצאות חיפוש עבור: <span className="text-neutral-400">"{searchQuery}"</span>
              </h1>

              {loadingFeed ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 animate-pulse">
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
                    <div key={i} className="aspect-video rounded-xl bg-neutral-900" />
                  ))}
                </div>
              ) : (
                <>
                  {searchChannels.length > 0 && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 pb-4 border-b border-neutral-800">
                      {searchChannels.map((ch) => (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => handleOpenChannel(ch.id)}
                          className="flex items-center gap-4 p-3 rounded-xl bg-[#161616] hover:bg-[#1f1f1f] border border-neutral-800/80 text-right transition-colors"
                        >
                          {ch.thumbnailUrl ? (
                            <MaskedImg
                              src={ch.thumbnailUrl}
                              alt={ch.title}
                              className="w-12 h-12 rounded-full object-cover shrink-0 bg-neutral-800"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-full bg-neutral-800 flex items-center justify-center font-bold text-white shrink-0">
                              {ch.title[0] || 'C'}
                            </div>
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-bold text-white truncate">
                              {ch.title}
                            </div>
                            <div className="text-xs text-neutral-400">
                              {ch.subscriberCount || 'ערוץ YouTube'}
                            </div>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}

                  {searchVideos.length === 0 ? (
                    <p className="text-sm text-neutral-400">לא נמצאו סרטונים מתאימים.</p>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                      {searchVideos.map((v) => (
                        <VideoCard
                          key={v.id}
                          video={v}
                          onWatch={(sel) => handleWatchVideo(sel, searchVideos)}
                          onOpenChannel={handleOpenChannel}
                        />
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            /* Home Feed */
            <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-5">
              {/* Interactive Filter Chips */}
              <div className="flex items-center gap-2 overflow-x-auto pb-2">
                {HOME_FILTERS.map((f) => {
                  const active = homeFilter === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => handleSelectHomeFilter(f.id)}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                        active
                          ? 'bg-white text-black'
                          : 'bg-neutral-800/90 text-neutral-200 hover:bg-neutral-700'
                      }`}
                    >
                      {f.label}
                    </button>
                  );
                })}
              </div>

              {loadingFeed ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5 animate-pulse">
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((i) => (
                    <div key={i} className="space-y-2.5">
                      <div className="aspect-video rounded-xl bg-neutral-900" />
                      <div className="h-4 bg-neutral-900 rounded w-5/6" />
                      <div className="h-3 bg-neutral-900 rounded w-1/2" />
                    </div>
                  ))}
                </div>
              ) : homeVideos.length === 0 ? (
                <div className="py-12 text-center space-y-3">
                  <p className="text-sm text-neutral-400">לא נטענו סרטונים בפיד עדיין.</p>
                  <button
                    type="button"
                    onClick={() => loadHomeFeed(homeFilter, subscriptions)}
                    className="px-4 py-2 bg-neutral-800 hover:bg-neutral-700 text-white text-xs font-semibold rounded-lg"
                  >
                    רענן פיד
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-6">
                  {homeVideos.map((v) => (
                    <VideoCard
                      key={v.id}
                      video={v}
                      onWatch={(sel) => handleWatchVideo(sel, homeVideos)}
                      onOpenChannel={handleOpenChannel}
                    />
                  ))}
                </div>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

import React, { useState } from 'react';
import { ListVideo, Play, ArrowRight } from 'lucide-react';
import { YTPlaylist, YTVideo } from '../types';
import { fetchPlaylistVideos } from '../lib/youtubeApi';
import { VideoCard } from './VideoCard';
import { MaskedImg } from './MaskedImg';

interface PlaylistsViewProps {
  playlists: YTPlaylist[];
  loading: boolean;
  onWatch: (video: YTVideo, list: YTVideo[]) => void;
  onOpenChannel: (channelId: string) => void;
}

export const PlaylistsView: React.FC<PlaylistsViewProps> = ({
  playlists,
  loading,
  onWatch,
  onOpenChannel,
}) => {
  const [selectedPlaylist, setSelectedPlaylist] = useState<YTPlaylist | null>(null);
  const [items, setItems] = useState<YTVideo[]>([]);
  const [loadingItems, setLoadingItems] = useState(false);

  const handleOpenPlaylist = async (pl: YTPlaylist) => {
    setSelectedPlaylist(pl);
    setLoadingItems(true);
    try {
      const vids = await fetchPlaylistVideos(pl.id);
      setItems(vids);
    } finally {
      setLoadingItems(false);
    }
  };

  if (selectedPlaylist) {
    return (
      <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-neutral-800">
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setSelectedPlaylist(null)}
              className="text-xs font-semibold text-neutral-400 hover:text-white flex items-center gap-1.5 mb-2"
            >
              <ArrowRight className="w-4 h-4" />
              <span>כל רשימות ההשמעה</span>
            </button>
            <h1 className="text-2xl font-extrabold text-white">{selectedPlaylist.title}</h1>
            <p className="text-xs text-neutral-400 tabular-nums">
              {selectedPlaylist.itemCount} סרטונים ברשימה
            </p>
          </div>

          {items.length > 0 && (
            <button
              type="button"
              onClick={() => onWatch(items[0], items)}
              className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white text-xs font-bold rounded-xl flex items-center gap-1.5 transition-colors"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>נגן הכל</span>
            </button>
          )}
        </div>

        {loadingItems ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 animate-pulse">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="aspect-video rounded-xl bg-neutral-900" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <p className="text-sm text-neutral-400">רשימה זו ריקה.</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
            {items.map((v) => (
              <VideoCard
                key={v.id}
                video={v}
                onWatch={(selected) => onWatch(selected, items)}
                onOpenChannel={onOpenChannel}
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto p-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5 animate-pulse">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="aspect-video rounded-xl bg-neutral-900" />
        ))}
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-5">
      <h1 className="text-xl font-extrabold text-white">רשימות ההשמעה שלך</h1>

      {playlists.length === 0 ? (
        <p className="text-sm text-neutral-400">
          לא נמצאו רשימות השמעה בחשבון Google המחובר.
        </p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {playlists.map((pl) => (
            <button
              key={pl.id}
              type="button"
              onClick={() => handleOpenPlaylist(pl)}
              className="group text-right space-y-2.5"
            >
              <div className="relative aspect-video w-full rounded-xl overflow-hidden bg-neutral-900 border border-neutral-800">
                {pl.thumbnailUrl ? (
                  <MaskedImg
                    src={pl.thumbnailUrl}
                    alt={pl.title}
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center bg-neutral-900">
                    <ListVideo className="w-8 h-8 text-neutral-600" />
                  </div>
                )}
                <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded bg-black/85 text-white text-[11px] font-mono tabular-nums flex items-center gap-1">
                  <ListVideo className="w-3 h-3" />
                  <span>{pl.itemCount}</span>
                </div>
              </div>
              <div>
                <h3 className="text-sm font-semibold text-neutral-100 group-hover:text-white truncate">
                  {pl.title}
                </h3>
                <p className="text-xs text-neutral-500">צפה ברשימה המלאה</p>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

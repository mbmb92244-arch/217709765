import React, { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { YTChannel, YTVideo } from '../types';
import { fetchChannelView } from '../lib/youtubeApi';
import { VideoCard } from './VideoCard';
import { MaskedImg } from './MaskedImg';

interface ChannelViewProps {
  channelId: string;
  onBack: () => void;
  onWatch: (video: YTVideo, list: YTVideo[]) => void;
}

export const ChannelView: React.FC<ChannelViewProps> = ({
  channelId,
  onBack,
  onWatch,
}) => {
  const [channel, setChannel] = useState<YTChannel | null>(null);
  const [videos, setVideos] = useState<YTVideo[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    fetchChannelView(channelId)
      .then((res) => {
        if (!active) return;
        setChannel(res.channel);
        setVideos(res.videos);
      })
      .catch((err) => {
        if (active) setError(err?.message || 'שגיאה בטעינת הערוץ');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [channelId]);

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto p-6 space-y-6 animate-pulse">
        <div className="flex items-center gap-4">
          <div className="w-20 h-20 rounded-full bg-neutral-800" />
          <div className="space-y-2 flex-1">
            <div className="h-5 bg-neutral-800 rounded w-48" />
            <div className="h-3.5 bg-neutral-800 rounded w-72" />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
            <div key={i} className="aspect-video rounded-xl bg-neutral-900" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto p-4 sm:p-6 space-y-6">
      <button
        type="button"
        onClick={onBack}
        className="text-xs font-semibold text-neutral-400 hover:text-white flex items-center gap-1.5 transition-colors"
      >
        <ArrowRight className="w-4 h-4" />
        <span>חזרה</span>
      </button>

      {error && (
        <div className="p-3 rounded-xl bg-red-950/50 border border-red-900 text-xs text-red-200">
          {error}
        </div>
      )}

      {channel && (
        <div className="flex flex-col sm:flex-row items-start sm:items-center gap-5 pb-6 border-b border-neutral-800">
          {channel.thumbnailUrl ? (
            <MaskedImg
              src={channel.thumbnailUrl}
              alt={channel.title}
              className="w-20 h-20 sm:w-24 sm:h-24 rounded-full object-cover border border-neutral-700 shrink-0"
            />
          ) : (
            <div className="w-20 h-20 rounded-full bg-neutral-800 flex items-center justify-center text-2xl font-bold text-white">
              {channel.title[0] || 'C'}
            </div>
          )}

          <div className="space-y-1.5 min-w-0">
            <h1 className="text-2xl font-extrabold text-white">{channel.title}</h1>
            {channel.subscriberCount && (
              <div className="text-xs text-neutral-400 tabular-nums">
                {channel.subscriberCount}
              </div>
            )}
            {channel.description && (
              <p className="text-xs text-neutral-400 line-clamp-2 max-w-2xl">
                {channel.description}
              </p>
            )}
          </div>
        </div>
      )}

      {videos.length === 0 ? (
        <p className="text-sm text-neutral-400">לא נמצאו סרטונים בערוץ זה.</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
          {videos.map((v) => (
            <VideoCard
              key={v.id}
              video={v}
              onWatch={(selected) => onWatch(selected, videos)}
            />
          ))}
        </div>
      )}
    </div>
  );
};

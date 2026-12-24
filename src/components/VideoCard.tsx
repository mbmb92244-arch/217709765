import React, { useState } from 'react';
import { Play } from 'lucide-react';
import { YTVideo } from '../types';
import { MaskedImg } from './MaskedImg';

interface VideoCardProps {
  video: YTVideo;
  onWatch: (video: YTVideo) => void;
  onOpenChannel?: (channelId: string) => void;
}

export const VideoCard: React.FC<VideoCardProps> = ({
  video,
  onWatch,
  onOpenChannel,
}) => {
  const [imgError, setImgError] = useState(false);

  return (
    <article className="group flex flex-col gap-2.5">
      {/* 16:9 Thumbnail */}
      <button
        type="button"
        onClick={() => onWatch(video)}
        className="relative aspect-video w-full rounded-xl overflow-hidden bg-neutral-900 border border-neutral-800/70 text-right focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500"
      >
        {!imgError && video.thumbnailUrl ? (
          <MaskedImg
            src={video.thumbnailUrl}
            alt={video.title}
            onError={() => setImgError(true)}
            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-neutral-800 to-neutral-950 flex flex-col items-center justify-center p-4 text-center">
            <Play className="w-8 h-8 text-red-500 mb-2" />
            <span className="text-xs text-neutral-400 line-clamp-2">{video.title}</span>
          </div>
        )}

        {video.duration && (
          <span className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded bg-black/85 text-white text-[11px] font-mono tabular-nums font-medium">
            {video.duration}
          </span>
        )}
      </button>

      {/* Unboxed Clean Metadata */}
      <div className="flex gap-2.5 px-0.5 items-start">
        {video.channelAvatar && (
          <button
            type="button"
            onClick={() => {
              if (video.channelId && onOpenChannel) onOpenChannel(video.channelId);
              else onWatch(video);
            }}
            className="shrink-0 mt-0.5"
          >
            <MaskedImg
              src={video.channelAvatar}
              alt={video.channelTitle}
              className="w-9 h-9 rounded-full object-cover bg-neutral-800 border border-neutral-800"
            />
          </button>
        )}

        <div className="min-w-0 flex-1 space-y-1">
          <button
            type="button"
            onClick={() => onWatch(video)}
            className="text-right block w-full"
          >
            <h3 className="text-sm font-semibold text-neutral-100 group-hover:text-white leading-snug line-clamp-2">
              {video.title}
            </h3>
          </button>

          <div className="text-xs text-neutral-400 space-y-0.5">
            {video.channelTitle && (
              <button
                type="button"
                onClick={() => {
                  if (video.channelId && onOpenChannel) {
                    onOpenChannel(video.channelId);
                  } else {
                    onWatch(video);
                  }
                }}
                className="hover:text-neutral-200 transition-colors block truncate max-w-full text-right"
              >
                {video.channelTitle}
              </button>
            )}

            {(video.viewText || video.publishedText) && (
              <div className="flex items-center gap-1.5 text-[12px] text-neutral-500 tabular-nums">
                {video.viewText && <span>{video.viewText}</span>}
                {video.viewText && video.publishedText && <span aria-hidden="true">·</span>}
                {video.publishedText && <span>{video.publishedText}</span>}
              </div>
            )}
          </div>
        </div>
      </div>
    </article>
  );
};

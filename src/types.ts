export type ViewTab =
  | 'home'
  | 'subscriptions'
  | 'liked'
  | 'playlists'
  | 'history'
  | 'search'
  | 'channel'
  | 'watch'
  | 'extension';

export interface YTVideo {
  id: string;
  title: string;
  description?: string;
  channelId: string;
  channelTitle: string;
  channelAvatar?: string;
  thumbnailUrl: string;
  duration?: string;
  viewText?: string;
  publishedText?: string;
}

export interface YTChannel {
  id: string;
  title: string;
  description: string;
  thumbnailUrl: string;
  subscriberCount?: string;
}

export interface YTPlaylist {
  id: string;
  title: string;
  description: string;
  thumbnailUrl: string;
  itemCount: number;
}

export interface YTComment {
  id: string;
  authorName: string;
  authorAvatar: string;
  text: string;
  likeCount: string | number;
  publishedAt: string;
}

import { YTVideo, YTChannel, YTPlaylist, YTComment } from '../types';
import { getAccessToken } from './firebaseAuth';

export function proxyImg(url?: string): string {
  if (!url) return '';
  if (url.startsWith('/api/x/i/') || url.startsWith('data:') || url.startsWith('/')) {
    return url;
  }
  return url;
}

export function extractYouTubeId(rawStr: string): string | null {
  if (!rawStr) return null;
  let text = rawStr.trim();
  try {
    text = decodeURIComponent(text);
  } catch {
    // ignore
  }
  if (/^[a-zA-Z0-9_-]{11}$/.test(text)) return text;

  try {
    if (text.includes('url=')) {
      const u = new URL(text.startsWith('http') ? text : `https://${text}`);
      const nested = u.searchParams.get('url');
      if (nested) {
        const res = extractYouTubeId(nested);
        if (res) return res;
      }
    }
  } catch {
    // ignore
  }

  const patterns = [
    /(?:youtu\.be\/|youtube\.com\/(?:embed\/|v\/|watch\?v=|watch\?.+&v=|shorts\/))([a-zA-Z0-9_-]{11})/i,
    /v=([a-zA-Z0-9_-]{11})/i,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m?.[1]) return m[1];
  }
  return null;
}

export class AuthRequiredError extends Error {
  constructor(message = 'נדרשת התחברות לחשבון Google') {
    super(message);
    this.name = 'AuthRequiredError';
  }
}

export class ApiDisabledError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ApiDisabledError';
  }
}

async function postJson<T = any>(url: string, body: Record<string, any>, withAuth = false): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (withAuth) {
    const token = getAccessToken();
    if (!token) throw new AuthRequiredError();
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });

  if (res.status === 401) {
    throw new AuthRequiredError('פג תוקף החיבור לחשבון Google, לחץ להתחברות מחדש');
  }

  const data = await res.json();
  if (!res.ok) {
    if (res.status === 403 && data?.reason === 'accessNotConfigured') {
      throw new ApiDisabledError(data.error || 'יש להפעיל את YouTube Data API v3 בפרויקט');
    }
    throw new Error(data?.error || `שגיאת שרת (${res.status})`);
  }
  return data as T;
}

export async function browseCategory(category: string): Promise<YTVideo[]> {
  const data = await postJson<{ videos: YTVideo[] }>('/api/browse', { category });
  return data.videos || [];
}

export async function searchYouTube(
  query: string
): Promise<{ videos: YTVideo[]; channels: YTChannel[] }> {
  return postJson<{ videos: YTVideo[]; channels: YTChannel[] }>('/api/find', { query });
}

export async function fetchChannelView(
  channelId: string
): Promise<{ channel: YTChannel; videos: YTVideo[] }> {
  return postJson<{ channel: YTChannel; videos: YTVideo[] }>('/api/channel', { channelId });
}

export async function fetchWatchMeta(videoId: string): Promise<{
  id: string;
  title: string;
  authorName: string;
  thumbnailUrl: string;
  related: YTVideo[];
  comments: YTComment[];
}> {
  return postJson('/api/watch-meta', { videoId });
}

export async function fetchSubscriptions(): Promise<YTChannel[]> {
  const data = await postJson<{ channels: YTChannel[] }>(
    '/api/account',
    { action: 'subscriptions' },
    true
  );
  return data.channels || [];
}

export async function fetchSubscriptionFeed(channelIds: string[]): Promise<YTVideo[]> {
  if (channelIds.length === 0) return [];
  const data = await postJson<{ videos: YTVideo[] }>(
    '/api/account',
    { action: 'subFeed', channelIds },
    true
  );
  return data.videos || [];
}

export async function fetchMyLikedVideos(): Promise<YTVideo[]> {
  const data = await postJson<{ videos: YTVideo[] }>(
    '/api/account',
    { action: 'liked' },
    true
  );
  return data.videos || [];
}

export async function fetchMyPlaylists(): Promise<YTPlaylist[]> {
  const data = await postJson<{ playlists: YTPlaylist[] }>(
    '/api/account',
    { action: 'playlists' },
    true
  );
  return data.playlists || [];
}

export async function fetchPlaylistVideos(playlistId: string): Promise<YTVideo[]> {
  const data = await postJson<{ videos: YTVideo[] }>(
    '/api/account',
    { action: 'playlistItems', playlistId },
    true
  );
  return data.videos || [];
}

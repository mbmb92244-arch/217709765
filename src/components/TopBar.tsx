import React, { useState } from 'react';
import { Menu, Search, X, LogOut, Play } from 'lucide-react';
import { User } from 'firebase/auth';
import { GoogleSignInButton } from './GoogleSignInButton';
import { proxyImg } from '../lib/youtubeApi';

interface TopBarProps {
  user: User | null;
  hasToken: boolean;
  isLoggingIn: boolean;
  onLogin: () => void;
  onLogout: () => void;
  onSearch: (query: string) => void;
  onToggleSidebar: () => void;
  onGoHome: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  user,
  hasToken,
  isLoggingIn,
  onLogin,
  onLogout,
  onSearch,
  onToggleSidebar,
  onGoHome,
}) => {
  const [query, setQuery] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (query.trim()) {
      onSearch(query.trim());
    }
  };

  return (
    <header className="sticky top-0 z-40 h-16 bg-[#0f0f0f]/95 backdrop-blur-md border-b border-neutral-800/80 px-4 flex items-center justify-between gap-4 sm:gap-8">
      {/* Zone 1: Menu + Brand */}
      <div className="flex items-center gap-3 shrink-0">
        <button
          type="button"
          onClick={onToggleSidebar}
          className="p-2 text-neutral-300 hover:text-white hover:bg-neutral-800 rounded-full transition-colors"
          aria-label="תפריט ניווט"
        >
          <Menu className="w-5 h-5" />
        </button>

        <button
          type="button"
          onClick={onGoHome}
          className="flex items-center gap-2 whitespace-nowrap shrink-0 focus-visible:outline-none"
        >
          <span className="w-8 h-6 rounded-md bg-red-600 flex items-center justify-center text-white shadow-sm">
            <Play className="w-3.5 h-3.5 fill-current" />
          </span>
          <span className="text-lg font-extrabold tracking-tight text-white">
            YouTube <span className="text-red-500 font-bold">האישי</span>
          </span>
        </button>
      </div>

      {/* Zone 2: Central Search / Direct URL Bar */}
      <form onSubmit={handleSubmit} className="flex-1 max-w-2xl">
        <div className="flex items-center bg-[#121212] border border-neutral-800 focus-within:border-neutral-500 rounded-full overflow-hidden transition-colors">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="חפש ביוטיוב או הדבק קישור לסרטון..."
            className="flex-1 bg-transparent text-sm text-white placeholder-neutral-500 px-4 py-2 focus:outline-none min-w-0"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="p-2 text-neutral-400 hover:text-white transition-colors"
              aria-label="נקה חיפוש"
            >
              <X className="w-4 h-4" />
            </button>
          )}
          <button
            type="submit"
            className="px-4 py-2 bg-neutral-800/90 hover:bg-neutral-700 text-neutral-200 border-r border-neutral-800 transition-colors flex items-center justify-center"
            aria-label="חפש"
          >
            <Search className="w-4 h-4" />
          </button>
        </div>
      </form>

      {/* Zone 3: Google Account Action */}
      <div className="flex items-center gap-3 shrink-0">
        {user && hasToken ? (
          <div className="flex items-center gap-2.5">
            {user.photoURL ? (
              <img
                src={proxyImg(user.photoURL)}
                alt={user.displayName || 'פרופיל'}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full object-cover border border-neutral-700"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-red-600 text-white text-xs font-bold flex items-center justify-center">
                {(user.displayName || user.email || 'U')[0].toUpperCase()}
              </div>
            )}
            <span className="hidden lg:inline text-xs font-semibold text-neutral-200 max-w-[140px] truncate">
              {user.displayName || user.email}
            </span>
            <button
              type="button"
              onClick={onLogout}
              className="p-2 text-neutral-400 hover:text-white hover:bg-neutral-800 rounded-full transition-colors"
              title="התנתק מחשבון Google"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <GoogleSignInButton
            onClick={onLogin}
            disabled={isLoggingIn}
            label={isLoggingIn ? 'מתחבר...' : 'התחבר עם Google'}
          />
        )}
      </div>
    </header>
  );
};

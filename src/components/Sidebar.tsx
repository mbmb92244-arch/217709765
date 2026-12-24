import React from 'react';
import { Home, Tv, ThumbsUp, ListVideo, History, ChevronLeft, Puzzle } from 'lucide-react';
import { ViewTab, YTChannel } from '../types';

interface SidebarProps {
  activeTab: ViewTab;
  isOpen: boolean;
  subscriptions: YTChannel[];
  activeChannelId?: string;
  onSelectTab: (tab: ViewTab) => void;
  onSelectChannel: (channelId: string) => void;
  onCloseMobile: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  isOpen,
  subscriptions,
  activeChannelId,
  onSelectTab,
  onSelectChannel,
  onCloseMobile,
}) => {
  const navItems: { id: ViewTab; label: string; icon: React.ReactNode }[] = [
    { id: 'home', label: 'דף הבית', icon: <Home className="w-5 h-5" /> },
    { id: 'subscriptions', label: 'המנויים שלי', icon: <Tv className="w-5 h-5" /> },
    { id: 'playlists', label: 'רשימות השמעה', icon: <ListVideo className="w-5 h-5" /> },
    { id: 'liked', label: 'סרטונים שאהבתי', icon: <ThumbsUp className="w-5 h-5" /> },
    { id: 'history', label: 'היסטוריית צפייה', icon: <History className="w-5 h-5" /> },
    { id: 'extension', label: 'תוסף לדפדפן Chrome', icon: <Puzzle className="w-5 h-5" /> },
  ];

  const handleNav = (tab: ViewTab) => {
    onSelectTab(tab);
    onCloseMobile();
  };

  return (
    <>
      {/* Mobile backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/60 lg:hidden"
          onClick={onCloseMobile}
        />
      )}

      <aside
        className={`fixed lg:sticky top-16 right-0 z-30 h-[calc(100vh-4rem)] w-60 shrink-0 bg-[#0f0f0f] border-l border-neutral-800/80 overflow-y-auto transition-transform duration-200 ${
          isOpen ? 'translate-x-0' : 'translate-x-full lg:hidden'
        }`}
      >
        <div className="p-3 space-y-1">
          {navItems.map((item) => {
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNav(item.id)}
                className={`w-full flex items-center gap-3.5 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-neutral-800 text-white font-semibold'
                    : 'text-neutral-300 hover:bg-neutral-900 hover:text-white'
                }`}
              >
                <span className={isActive ? 'text-red-500' : 'text-neutral-400'}>
                  {item.icon}
                </span>
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Subscribed Channels Quick Access */}
        {subscriptions.length > 0 && (
          <div className="mt-2 pt-3 px-3 pb-6 border-t border-neutral-800/80">
            <div className="px-3 mb-2 flex items-center justify-between text-xs font-semibold text-neutral-400">
              <span>ערוצים במנוי ({subscriptions.length})</span>
              <button
                type="button"
                onClick={() => handleNav('subscriptions')}
                className="text-neutral-400 hover:text-white flex items-center gap-0.5"
              >
                <span>הכל</span>
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="space-y-0.5">
              {subscriptions.slice(0, 14).map((ch) => {
                const isSelected = activeTab === 'channel' && activeChannelId === ch.id;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => {
                      onSelectChannel(ch.id);
                      onCloseMobile();
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-xs transition-colors ${
                      isSelected
                        ? 'bg-neutral-800 text-white font-semibold'
                        : 'text-neutral-300 hover:bg-neutral-900 hover:text-white'
                    }`}
                  >
                    {ch.thumbnailUrl ? (
                      <img
                        src={ch.thumbnailUrl}
                        alt={ch.title}
                        referrerPolicy="no-referrer"
                        className="w-6 h-6 rounded-full object-cover shrink-0 bg-neutral-800"
                      />
                    ) : (
                      <div className="w-6 h-6 rounded-full bg-neutral-800 text-[10px] font-bold flex items-center justify-center shrink-0">
                        {ch.title[0]}
                      </div>
                    )}
                    <span className="truncate">{ch.title}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </aside>
    </>
  );
};

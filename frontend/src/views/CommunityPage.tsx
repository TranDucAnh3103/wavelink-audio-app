'use client';

import React, { useState, useEffect, useRef } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Users,
  ShieldAlert,
  Crown,
  MessageSquare,
  Trophy,
  Radio,
  Share2,
  MessageCircle,
  Headphones,
  Send,
  RefreshCw,
} from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { useDelayedFallback } from '@/hooks/useDelayedFallback';
import { toast } from '@/components/ui/Toast';
import { api } from '@/services/api';
import { CommunityListSkeleton } from '@/components/common/Skeletons';
import { buildPlayerPath } from '@/lib/slug';
import { CommunityMessage, TopListener, VipRankingMember, WSCommunityMessage } from '@/types';

type TabKey = 'chat' | 'top10' | 'vip';

const TAB_ITEMS: Array<{ key: TabKey; id: string; label: string }> = [
  { key: 'chat', id: 'community-tab-chat', label: 'Phòng Chat' },
  { key: 'top10', id: 'community-tab-top10', label: 'Top 10 Giờ Nghe' },
  { key: 'vip', id: 'community-tab-vip', label: 'Bảng Vàng VIP' },
];

export const CommunityPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useAuthStore();

  const tabFromUrl = searchParams.get('tab') as TabKey;
  const [activeTab, setActiveTab] = useState<TabKey>(
    tabFromUrl === 'top10' || tabFromUrl === 'vip' ? tabFromUrl : 'chat'
  );

  const shareAudioIdParam = searchParams.get('shareAudioId');
  const shareTitleParam = searchParams.get('shareTitle');

  const parseShareAudioId = (raw: string | null): number | undefined => {
    if (!raw) return undefined;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : undefined;
  };

  const [messages, setMessages] = useState<CommunityMessage[]>([]);
  const [inputVal, setInputVal] = useState<string>(
    shareTitleParam
      ? `Đang nghe truyện "${shareTitleParam}" cực hay, anh em vào nghe cùng nhé!`
      : ''
  );
  const [pendingShareAudioId, setPendingShareAudioId] = useState<number | undefined>(() =>
    parseShareAudioId(shareAudioIdParam)
  );
  const [isSending, setIsSending] = useState(false);
  const [onlineCount, setOnlineCount] = useState<number>(1);
  const [vipCount, setVipCount] = useState<number>(0);
  const chatBottomRef = useRef<HTMLDivElement | null>(null);
  const chatListRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Record<TabKey, HTMLButtonElement | null>>({
    chat: null,
    top10: null,
    vip: null,
  });

  const [topListeners, setTopListeners] = useState<TopListener[]>([]);
  const [loadingTop, setLoadingTop] = useState<boolean>(false);

  const [vipMembers, setVipMembers] = useState<VipRankingMember[]>([]);
  const [loadingVip, setLoadingVip] = useState<boolean>(false);
  const isMountedRef = useRef(true);

  const scrollPageToTop = () => {
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
    }
  };

  useEffect(() => {
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo(0, 0);
    }
  }, []);

  useEffect(() => {
    scrollPageToTop();
  }, [activeTab]);

  const handleTabChange = (tab: TabKey) => {
    setActiveTab(tab);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('tab', tab);
      return next;
    });
    tabRefs.current[tab]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    scrollPageToTop();
  };

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, currentKey: TabKey) => {
    const idx = TAB_ITEMS.findIndex((t) => t.key === currentKey);
    if (idx === -1) return;
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % TAB_ITEMS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + TAB_ITEMS.length) % TAB_ITEMS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = TAB_ITEMS.length - 1;

    if (nextIdx !== null) {
      e.preventDefault();
      const targetTab = TAB_ITEMS[nextIdx].key;
      tabRefs.current[targetTab]?.focus();
    }
  };

  useEffect(() => {
    isMountedRef.current = true;

    api.community.getOnlineSummary().then((summary) => {
      if (isMountedRef.current && summary) {
        if (summary.onlineCount > 0) setOnlineCount(summary.onlineCount);
        setVipCount(summary.vipCount);
      }
    });

    const loadMessages = async () => {
      try {
        const data = await api.community.getMessages();
        if (isMountedRef.current) {
          setMessages(data);
        }
      } catch (err) {
        console.error('Lỗi tải tin nhắn', err);
      }
    };

    loadMessages();

    const disconnectWs = api.community.connectWebSocket((wsMsg: WSCommunityMessage) => {
      if (!isMountedRef.current) return;

      if (wsMsg.type === 'online_count' && typeof wsMsg.count === 'number') {
        setOnlineCount(wsMsg.count);
      } else if (wsMsg.type === 'new_message' && wsMsg.data) {
        const incoming = wsMsg.data as CommunityMessage;
        setMessages((prev) => {
          if (prev.some((m) => String(m.id) === String(incoming.id))) {
            return prev;
          }
          return [...prev, incoming];
        });
      } else if (wsMsg.type === 'delete_message' && wsMsg.data) {
        const deleted = wsMsg.data as { id: number | string };
        setMessages((prev) => prev.filter((m) => String(m.id) !== String(deleted.id)));
      } else if (wsMsg.type === 'clear_messages') {
        setMessages([]);
      }
    });

    return () => {
      isMountedRef.current = false;
      disconnectWs();
    };
  }, []);

  useEffect(() => {
    const nextAudioId = parseShareAudioId(shareAudioIdParam);
    if (nextAudioId !== undefined) {
      setPendingShareAudioId(nextAudioId);
    }
    if (shareTitleParam) {
      setInputVal((prev) =>
        prev.trim()
          ? prev
          : `Đang nghe truyện "${shareTitleParam}" cực hay, anh em vào nghe cùng nhé!`
      );
    }
  }, [shareAudioIdParam, shareTitleParam]);

  useEffect(() => {
    if (activeTab === 'chat' && chatListRef.current) {
      chatListRef.current.scrollTop = chatListRef.current.scrollHeight;
    }
  }, [messages, activeTab]);

  const fetchTopListeners = async () => {
    if (!isMountedRef.current) return;
    setLoadingTop(true);
    try {
      const data = await api.community.getTopListeners();
      if (isMountedRef.current) {
        setTopListeners(data);
      }
    } catch {
      if (isMountedRef.current) {
        toast.error('Không thể cập nhật Bảng xếp hạng giờ nghe');
      }
    } finally {
      if (isMountedRef.current) {
        setLoadingTop(false);
      }
    }
  };

  const fetchVipMembers = async () => {
    if (!isMountedRef.current) return;
    setLoadingVip(true);
    try {
      const data = await api.community.getVipLeaderboard();
      if (isMountedRef.current) {
        setVipMembers(data);
      }
    } catch {
      if (isMountedRef.current) {
        toast.error('Không thể cập nhật Bảng vàng VIP');
      }
    } finally {
      if (isMountedRef.current) {
        setLoadingVip(false);
      }
    }
  };

  useEffect(() => {
    if (activeTab === 'top10' && topListeners.length === 0) {
      fetchTopListeners();
    } else if (activeTab === 'vip' && vipMembers.length === 0) {
      fetchVipMembers();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  const showTopSkeleton = useDelayedFallback(loadingTop && topListeners.length === 0, 180);
  const showVipSkeleton = useDelayedFallback(loadingVip && vipMembers.length === 0, 180);

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = inputVal.trim();
    if (!text || isSending) return;

    setIsSending(true);
    try {
      const senderName =
        user?.isGuest || user?.role === 'GUEST' || !user?.id ? 'Khách Nghe Thử' : user.username;
      const newMsg = await api.community.sendMessage(text, pendingShareAudioId, senderName, {
        throwOnError: true,
      });
      setMessages((prev) => {
        if (prev.some((m) => String(m.id) === String(newMsg.id))) {
          return prev;
        }
        return [...prev, newMsg];
      });
      setInputVal('');
      setPendingShareAudioId(undefined);
      if (shareAudioIdParam) {
        setSearchParams((prev) => {
          const next = new URLSearchParams(prev);
          next.delete('shareAudioId');
          next.delete('shareTitle');
          return next;
        });
      }
      toast.success('Đã gửi tin nhắn lên cộng đồng!');
    } catch (err) {
      const errMsg = (err as { message?: string })?.message;
      toast.error(errMsg || 'Không thể gửi tin nhắn. Vui lòng thử lại!');
    } finally {
      setIsSending(false);
    }
  };

  const formatMsgTime = (isoString?: string) => {
    if (!isoString) return 'Vừa xong';
    try {
      const date = new Date(isoString);
      const diffMin = Math.round((Date.now() - date.getTime()) / 60000);
      if (diffMin < 1) return 'Vừa xong';
      if (diffMin < 60) return `${diffMin} phút trước`;
      const diffHour = Math.floor(diffMin / 60);
      if (diffHour < 24) return `${diffHour} giờ trước`;
      return date.toLocaleDateString('vi-VN', { hour: '2-digit', minute: '2-digit' });
    } catch {
      return 'Vừa xong';
    }
  };

  const isAdmin = user?.role === 'ADMIN';
  const isVipOrAdmin = user?.role === 'ADMIN' || user?.role === 'VIP' || user?.membership === 'VIP';

  return (
    <div className="w-full max-w-5xl mx-auto px-4 md:px-6 flex flex-col pb-36 md:pb-28 gap-4 pt-2 fade-in-comic">
      {/* Header tinh gọn tập trung vào cộng đồng */}
      <div className="card-comic px-4 py-3 bg-[#FFE600] text-[#111113] flex items-center justify-between gap-3 border-2 border-[#111113]">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl border-2 border-[#111113] bg-white flex items-center justify-center shadow-comic-sm shrink-0">
            <Users className="w-4.5 h-4.5 text-[#3A86FF]" strokeWidth={2.5} />
          </div>
          <div className="flex flex-col min-w-0">
            <h1 className="font-comic font-extrabold text-sm sm:text-base uppercase tracking-tight text-[#111113] truncate">
              Cộng Đồng Độc Giả
            </h1>
            <span className="text-[11px] font-bold text-[#111113]/75">
              {onlineCount} trực tuyến · {vipCount} thành viên VIP
            </span>
          </div>
        </div>

        {(isAdmin || !isVipOrAdmin) && (
          <div className="flex items-center gap-2 shrink-0">
            {isAdmin ? (
              <Link
                to="/admin/community"
                className="btn-comic btn-comic-red text-[11px] py-1.5 px-3"
              >
                <ShieldAlert className="w-3.5 h-3.5 text-[#FFE600]" strokeWidth={2.5} />
                <span>Quản Lý</span>
              </Link>
            ) : (
              <Link
                to="/membership"
                className="btn-comic btn-comic-purple text-[11px] py-1.5 px-3"
              >
                <Crown className="w-3.5 h-3.5" strokeWidth={2.5} />
                <span>Lên VIP</span>
              </Link>
            )}
          </div>
        )}
      </div>

      {/* Thanh điều hướng 3 tab chuẩn Accessibility (single row, aria-selected + underline indicator) */}
      <div
        role="tablist"
        aria-label="Khu vực cộng đồng"
        className="flex flex-nowrap items-center gap-2 border-b-2 border-[var(--border-ink)] pb-2.5 overflow-x-auto no-scrollbar"
      >
        <button
          ref={(el) => {
            tabRefs.current.chat = el;
          }}
          id="community-tab-chat"
          type="button"
          role="tab"
          aria-selected={activeTab === 'chat'}
          tabIndex={activeTab === 'chat' ? 0 : -1}
          onClick={() => handleTabChange('chat')}
          onKeyDown={(e) => handleTabKeyDown(e, 'chat')}
          className={`relative flex-none flex items-center gap-1.5 px-4 py-2 rounded-xl border-2 font-black text-xs transition-colors cursor-pointer whitespace-nowrap after:content-[''] after:absolute after:inset-x-3 after:bottom-0 after:border-b-[3px] after:transition-opacity ${
            activeTab === 'chat'
              ? 'bg-[#3A86FF] text-white border-[#111113] shadow-comic-sm after:border-[#FFE600] after:opacity-100'
              : 'bg-[var(--surface-card)] border-[var(--border-ink)] text-[var(--ink-primary)] hover:bg-[var(--surface-muted)] after:opacity-0'
          }`}
        >
          <MessageSquare className="w-3.5 h-3.5 shrink-0" strokeWidth={2.5} />
          <span>Phòng Chat</span>
          <span className="text-[10px] font-mono opacity-85">({onlineCount})</span>
        </button>

        <button
          ref={(el) => {
            tabRefs.current.top10 = el;
          }}
          id="community-tab-top10"
          type="button"
          role="tab"
          aria-selected={activeTab === 'top10'}
          tabIndex={activeTab === 'top10' ? 0 : -1}
          onClick={() => handleTabChange('top10')}
          onKeyDown={(e) => handleTabKeyDown(e, 'top10')}
          className={`relative flex-none flex items-center gap-1.5 px-4 py-2 rounded-xl border-2 font-black text-xs transition-colors cursor-pointer whitespace-nowrap after:content-[''] after:absolute after:inset-x-3 after:bottom-0 after:border-b-[3px] after:transition-opacity ${
            activeTab === 'top10'
              ? 'bg-[#FFE600] text-[#111113] border-[#111113] shadow-comic-sm after:border-[#111113] after:opacity-100'
              : 'bg-[var(--surface-card)] border-[var(--border-ink)] text-[var(--ink-primary)] hover:bg-[var(--surface-muted)] after:opacity-0'
          }`}
        >
          <Trophy className="w-3.5 h-3.5 text-[#D97706] shrink-0" strokeWidth={2.5} />
          <span>Top 10 Giờ Nghe</span>
        </button>

        <button
          ref={(el) => {
            tabRefs.current.vip = el;
          }}
          id="community-tab-vip"
          type="button"
          role="tab"
          aria-selected={activeTab === 'vip'}
          tabIndex={activeTab === 'vip' ? 0 : -1}
          onClick={() => handleTabChange('vip')}
          onKeyDown={(e) => handleTabKeyDown(e, 'vip')}
          className={`relative flex-none flex items-center gap-1.5 px-4 py-2 rounded-xl border-2 font-black text-xs transition-colors cursor-pointer whitespace-nowrap after:content-[''] after:absolute after:inset-x-3 after:bottom-0 after:border-b-[3px] after:transition-opacity ${
            activeTab === 'vip'
              ? 'bg-[#8338EC] text-white border-[#111113] shadow-comic-sm after:border-[#FFE600] after:opacity-100'
              : 'bg-[var(--surface-card)] border-[var(--border-ink)] text-[var(--ink-primary)] hover:bg-[var(--surface-muted)] after:opacity-0'
          }`}
        >
          <Crown className="w-3.5 h-3.5 text-[#FFE600] shrink-0" strokeWidth={2.5} />
          <span>Bảng Vàng VIP</span>
          {vipCount > 0 && <span className="text-[10px] font-mono opacity-90">({vipCount})</span>}
        </button>
      </div>

      {/* TAB 1: PHÒNG CHAT REALTIME */}
      {activeTab === 'chat' && (
        <section
          role="tabpanel"
          aria-labelledby="community-tab-chat"
          className="card-comic p-4 flex flex-col gap-3 min-h-[480px] lg:min-h-[560px]"
        >
          <div className="flex items-center justify-between pb-2.5 border-b-2 border-[var(--border-ink)]">
            <div className="flex items-center gap-2">
              <Radio className="w-4 h-4 text-[#3A86FF]" strokeWidth={2.5} />
              <h2 className="font-extrabold text-xs sm:text-sm uppercase text-[var(--ink-primary)]">
                Thảo Luận Trực Tuyến
              </h2>
            </div>
            <span className="badge-comic badge-comic-teal text-[9px] font-black">
              {onlineCount} Online
            </span>
          </div>

          {pendingShareAudioId && (
            <div className="card-comic-sm p-2.5 bg-[var(--surface-accent-soft)] flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--ink-primary)] min-w-0">
                <Share2 className="w-4 h-4 text-[#3A86FF] shrink-0" strokeWidth={2.5} />
                <span className="truncate">
                  Đang đính kèm:{' '}
                  <span className="font-extrabold underline">{shareTitleParam || 'Truyện hay'}</span>
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setPendingShareAudioId(undefined);
                  setSearchParams((prev) => {
                    const next = new URLSearchParams(prev);
                    next.delete('shareAudioId');
                    next.delete('shareTitle');
                    return next;
                  });
                }}
                className="text-xs text-[#E63946] font-bold hover:underline shrink-0 px-1 cursor-pointer"
                aria-label="Hủy đính kèm truyện"
              >
                ✕ Hủy
              </button>
            </div>
          )}

          <div
            ref={chatListRef}
            className="flex flex-col gap-3 flex-1 min-h-[300px] max-h-[52vh] lg:max-h-[460px] overflow-y-auto no-scrollbar pr-1 pt-1"
          >
            {messages.length === 0 ? (
              <div className="flex flex-col items-center justify-center flex-1 py-12 text-[var(--ink-muted)] gap-2">
                <MessageCircle className="w-10 h-10 opacity-45" strokeWidth={1.75} />
                <span className="text-xs font-bold text-[var(--ink-secondary)]">
                  Chưa có tin nhắn nào. Hãy là người đầu tiên trò chuyện!
                </span>
              </div>
            ) : (
              messages.map((m) => {
                const isMe = user?.username && m.username === user.username;
                const isVipMsg = m.isVip || m.role === 'VIP' || m.role === 'ADMIN';
                const isAdminMsg = m.role === 'ADMIN';

                return (
                  <div
                    key={m.id}
                    className={`flex flex-col gap-1 ${isMe ? 'items-end' : 'items-start'}`}
                  >
                    <div
                      data-testid={`community-chat-header-${m.id}`}
                      className="flex items-center gap-1.5 flex-wrap px-0.5 max-w-[92%] sm:max-w-[82%]"
                    >
                      {m.userId && m.userId > 0 ? (
                        <Link
                          to={`/profile/${m.userId}`}
                          data-testid={`community-chat-user-card-${m.userId}`}
                          className="inline-flex items-center gap-1.5 min-w-0 hover:opacity-85 transition-opacity group"
                        >
                          <div className="w-6 h-6 rounded-full bg-[#FFE600] text-[#111113] flex items-center justify-center font-black text-[10px] shrink-0 overflow-hidden">
                            {m.avatarUrl ? (
                              <img
                                src={m.avatarUrl}
                                alt={m.username}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              (m.username || 'U').substring(0, 2).toUpperCase()
                            )}
                          </div>
                          <span
                            aria-hidden="true"
                            className="font-bold text-xs text-[var(--ink-muted)] shrink-0"
                          >
                            -
                          </span>
                          <span className="font-extrabold text-xs text-[var(--ink-primary)] truncate max-w-[160px] group-hover:text-[#3A86FF] group-hover:underline">
                            {m.username}
                          </span>
                          {isAdminMsg ? (
                            <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-[#E63946] text-white shrink-0">
                              ADMIN
                            </span>
                          ) : isVipMsg ? (
                            <span className="text-[9px] font-black uppercase px-1.5 py-0.5 rounded bg-[#FFE600] text-[#111113] shrink-0">
                              VIP
                            </span>
                          ) : null}
                        </Link>
                      ) : (
                        <div className="inline-flex items-center gap-1.5 min-w-0">
                          <div className="w-5 h-5 rounded-full bg-[var(--surface-muted)] text-[var(--ink-primary)] flex items-center justify-center font-black text-[9px] shrink-0">
                            {(m.username || 'K').substring(0, 2).toUpperCase()}
                          </div>
                          <span aria-hidden="true" className="font-bold text-xs text-[var(--ink-muted)] shrink-0">
                            -
                          </span>
                          <span className="font-extrabold text-xs text-[var(--ink-primary)]">
                            {m.username}
                          </span>
                        </div>
                      )}
                      <span
                        aria-hidden="true"
                        className="font-bold text-xs text-[var(--ink-muted)] shrink-0"
                      >
                        -
                      </span>
                      <span className="text-[10px] font-medium text-[var(--ink-muted)] shrink-0">
                        {formatMsgTime(m.createdAt)}
                      </span>
                    </div>

                    <div
                      data-testid={`community-chat-body-${m.id}`}
                      className={`rounded-xl px-3 py-2 text-xs max-w-[88%] sm:max-w-[78%] border border-black/10 dark:border-white/10 ${
                        isMe
                          ? 'bg-[#D8F3DC]/80 dark:bg-[#193324]'
                          : isVipMsg
                            ? 'bg-[#FFF9DB]/90 dark:bg-[#2D2A14]'
                            : 'bg-[var(--surface-elevated)]'
                      }`}
                    >
                      <p className="font-semibold text-[var(--ink-primary)] leading-relaxed whitespace-pre-wrap break-words">
                        {m.message}
                      </p>

                      {(m.sharedAudio || m.sharedAudioId) && (
                        <Link
                          to={buildPlayerPath({
                            id: m.sharedAudio?.id || m.sharedAudioId || 0,
                            title: m.sharedAudio?.title,
                          })}
                          className="mt-2 p-2.5 bg-[var(--surface-card)] rounded-xl border-2 border-[var(--border-ink)] flex items-center gap-2.5 shadow-comic-sm hover:bg-[var(--surface-muted)] transition-colors group"
                        >
                          <div className="w-11 h-11 rounded-lg border border-[var(--border-ink)] overflow-hidden bg-[#111113] shrink-0">
                            {m.sharedAudio?.thumbnailUrl ? (
                              <img
                                src={m.sharedAudio.thumbnailUrl}
                                alt={m.sharedAudio.title}
                                className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-[#FFE600]">
                                <Headphones className="w-5 h-5" />
                              </div>
                            )}
                          </div>
                          <div className="flex flex-col flex-1 min-w-0">
                            <span className="font-extrabold text-xs text-[var(--ink-primary)] truncate group-hover:text-[#3A86FF]">
                              {m.sharedAudio?.title || 'Bấm để nghe audio'}
                            </span>
                            <span className="text-[10px] font-semibold text-[var(--ink-muted)] truncate">
                              {m.sharedAudio?.author || 'Tác giả audio'}
                            </span>
                          </div>
                          <span className="btn-comic btn-comic-primary text-[10px] py-1 px-2.5 shrink-0">
                            Nghe
                          </span>
                        </Link>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={chatBottomRef} />
          </div>

          <form
            onSubmit={handleSendMessage}
            className="flex items-center gap-2 pt-2.5 border-t-2 border-[var(--border-ink)] mt-auto"
          >
            <input
              type="text"
              aria-label="Nội dung bình luận cộng đồng"
              placeholder={
                user ? 'Viết bình luận của bạn...' : 'Viết bình luận với danh tính độc giả...'
              }
              value={inputVal}
              onChange={(e) => setInputVal(e.target.value)}
              disabled={isSending}
              className="input-comic text-xs flex-1 min-w-0 font-medium"
              required
            />
            <button
              type="submit"
              disabled={isSending || !inputVal.trim()}
              className="btn-comic btn-comic-primary text-xs py-2 px-4 shrink-0 disabled:opacity-60"
            >
              <Send className={`w-3.5 h-3.5 ${isSending ? 'animate-pulse' : ''}`} />
              <span>Gửi</span>
            </button>
          </form>
        </section>
      )}

      {/* TAB 2: TOP 10 GIỜ NGHE */}
      {activeTab === 'top10' && (
        <section
          role="tabpanel"
          aria-labelledby="community-tab-top10"
          className="card-comic p-4 flex flex-col gap-3"
        >
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b-2 border-[var(--border-ink)]">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl border-2 border-[#111113] bg-[#FFE600] text-[#111113] flex items-center justify-center shadow-comic-sm shrink-0">
                <Trophy className="w-4.5 h-4.5" strokeWidth={2.5} />
              </div>
              <div className="flex flex-col min-w-0">
                <h2 className="font-extrabold text-sm uppercase text-[var(--ink-primary)] truncate">
                  Top 10 Cao Thủ Cày Giờ
                </h2>
                <span className="text-[10px] font-semibold text-[var(--ink-secondary)]">
                  Xếp hạng theo tổng thời lượng nghe audio
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={fetchTopListeners}
              disabled={loadingTop}
              className="w-9 h-9 rounded-xl border-2 border-[var(--border-ink)] bg-[var(--surface-elevated)] hover:bg-[#FFE600] hover:text-[#111113] flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-50"
              aria-label="Làm mới bảng xếp hạng giờ nghe"
            >
              <RefreshCw className={`w-4 h-4 ${loadingTop ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {showTopSkeleton ? (
            <CommunityListSkeleton count={5} />
          ) : topListeners.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-12 text-[var(--ink-muted)] gap-2">
              <Headphones className="w-10 h-10 opacity-40" />
              <span className="text-xs font-bold text-[var(--ink-secondary)]">
                Chưa có độc giả nào phát sinh giờ nghe trong hệ thống.
              </span>
              <span className="text-[10px]">Hãy là người đầu tiên nghe truyện để lên top!</span>
            </div>
          ) : (
            <ol className="flex flex-col gap-2.5">
              {topListeners.map((item) => {
                const isTop1 = item.rank === 1;
                const isTop2 = item.rank === 2;
                const isTop3 = item.rank === 3;
                const hasProfileLink = Boolean(item.userId && item.userId > 0);

                const cardContent = (
                  <>
                    <div
                      className={`absolute inset-0 ${
                        item.coverUrl
                          ? 'bg-gradient-to-r from-[#111113]/85 via-[#111113]/65 to-[#111113]/50'
                          : isTop1
                            ? 'bg-gradient-to-r from-[#92400E] via-[#B45309] to-[#D97706]'
                            : item.isVip
                              ? 'bg-gradient-to-r from-[#5B21B6] via-[#6D28D9] to-[#4C1D95]'
                              : 'bg-gradient-to-r from-[#1E293B] via-[#334155] to-[#0F172A]'
                      }`}
                    />
                    <div className="relative z-10 flex items-center gap-3 min-w-0 flex-1">
                      <span
                        className={`w-8 h-8 rounded-full border-2 border-[#111113] flex items-center justify-center font-black text-xs shrink-0 shadow-comic-sm ${
                          isTop1
                            ? 'bg-[#FFE600] text-[#111113]'
                            : isTop2
                              ? 'bg-slate-200 text-[#111113]'
                              : isTop3
                                ? 'bg-[#F4A261] text-[#111113]'
                                : 'bg-white text-[#111113]'
                        }`}
                      >
                        #{item.rank}
                      </span>

                      <div className="w-10 h-10 rounded-xl border-2 border-white/75 bg-[#FFE600] text-[#111113] flex items-center justify-center font-black text-xs shrink-0 overflow-hidden shadow-comic-sm">
                        {item.avatarUrl ? (
                          <img
                            src={item.avatarUrl}
                            alt={item.username}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          (item.username || 'U').substring(0, 2).toUpperCase()
                        )}
                      </div>

                      <div className="flex flex-col min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                          <span className="font-extrabold text-xs sm:text-sm text-white truncate drop-shadow-sm">
                            {item.username}
                          </span>
                          {item.isVip && (
                            <span className="badge-comic badge-comic-yellow text-[8px] py-0 px-1.5 font-black shrink-0">
                              VIP
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] font-semibold text-white/85 truncate">
                          {item.lastAudioTitle ? `Đang nghe: ${item.lastAudioTitle}` : 'Độc giả WaveLink'}
                        </span>
                      </div>
                    </div>

                    <div className="relative z-10 shrink-0 text-right flex flex-col items-end">
                      <span className="badge-comic badge-comic-white text-[11px] font-mono font-black py-0.5 px-2">
                        {item.totalHours}h
                      </span>
                    </div>
                  </>
                );

                return (
                  <li key={item.userId || item.username}>
                    {hasProfileLink ? (
                      <Link
                        to={`/profile/${item.userId}`}
                        data-testid={`community-top-user-card-${item.userId}`}
                        className="card-comic-sm relative overflow-hidden p-3.5 flex items-center justify-between gap-3 bg-cover bg-center hover:-translate-y-0.5 transition-all"
                        style={
                          item.coverUrl
                            ? { backgroundImage: `url(${item.coverUrl})` }
                            : undefined
                        }
                      >
                        {cardContent}
                      </Link>
                    ) : (
                      <div
                        className="card-comic-sm relative overflow-hidden p-3.5 flex items-center justify-between gap-3 bg-cover bg-center"
                        style={
                          item.coverUrl
                            ? { backgroundImage: `url(${item.coverUrl})` }
                            : undefined
                        }
                      >
                        {cardContent}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      )}

      {/* TAB 3: BẢNG VÀNG VIP */}
      {activeTab === 'vip' && (
        <section
          role="tabpanel"
          aria-labelledby="community-tab-vip"
          className="card-comic p-4 flex flex-col gap-3"
        >
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b-2 border-[var(--border-ink)]">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl border-2 border-[#111113] bg-[#8338EC] flex items-center justify-center shadow-comic-sm shrink-0">
                <Crown className="w-4.5 h-4.5 text-[#FFE600]" strokeWidth={2.5} />
              </div>
              <div className="flex flex-col min-w-0">
                <h2 className="font-extrabold text-sm uppercase text-[var(--ink-primary)] truncate">
                  Bảng Vàng Độc Giả VIP
                </h2>
                <span className="text-[10px] font-semibold text-[var(--ink-secondary)]">
                  Thành viên đồng hành cùng WaveLink Audio
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={fetchVipMembers}
              disabled={loadingVip}
              className="w-9 h-9 rounded-xl border-2 border-[var(--border-ink)] bg-[var(--surface-elevated)] hover:bg-[#FFE600] hover:text-[#111113] flex items-center justify-center transition-colors cursor-pointer shrink-0 disabled:opacity-50"
              aria-label="Làm mới bảng vàng VIP"
            >
              <RefreshCw className={`w-4 h-4 ${loadingVip ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {showVipSkeleton ? (
            <CommunityListSkeleton count={5} />
          ) : vipMembers.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-10 text-[var(--ink-muted)] gap-2">
              <Crown className="w-10 h-10 opacity-40" />
              <span className="text-xs font-bold text-[var(--ink-secondary)]">
                Chưa có thành viên nào kích hoạt gói VIP.
              </span>
              {!isVipOrAdmin && (
                <button
                  type="button"
                  onClick={() => navigate('/membership')}
                  className="btn-comic btn-comic-purple text-xs py-1.5 px-3 mt-1"
                >
                  <Crown className="w-3.5 h-3.5" />
                  <span>Nâng Cấp VIP Ngay</span>
                </button>
              )}
            </div>
          ) : (
            <ul className="flex flex-col gap-2.5">
              {vipMembers.map((m) => {
                const isVipAdmin = m.role === 'ADMIN';
                const hasProfileLink = Boolean(m.userId && m.userId > 0);

                const cardBody = (
                  <>
                    <div
                      className={`absolute inset-0 ${
                        m.coverUrl
                          ? 'bg-gradient-to-r from-[#111113]/85 via-[#111113]/65 to-[#111113]/50'
                          : isVipAdmin
                            ? 'bg-gradient-to-r from-[#991B1B] via-[#E63946] to-[#B91C1C]'
                            : 'bg-gradient-to-r from-[#5B21B6] via-[#8338EC] to-[#7209B7]'
                      }`}
                    />
                    <div className="relative z-10 flex items-center gap-3 min-w-0 flex-1">
                      <div className="w-10 h-10 rounded-xl border-2 border-white/75 bg-[#FFE600] text-[#111113] flex items-center justify-center font-black shrink-0 overflow-hidden shadow-comic-sm">
                        {m.avatarUrl ? (
                          <img
                            src={m.avatarUrl}
                            alt={m.username}
                            className="w-full h-full object-cover"
                          />
                        ) : isVipAdmin ? (
                          <ShieldAlert className="w-5 h-5 text-[#E63946]" />
                        ) : (
                          <Crown className="w-5 h-5 text-[#8338EC]" />
                        )}
                      </div>

                      <div className="flex flex-col min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-extrabold text-xs sm:text-sm text-white truncate drop-shadow-sm">
                            {m.username}
                          </span>
                          <span className="badge-comic badge-comic-yellow text-[8px] py-0 px-1.5 font-black shrink-0">
                            {m.vipBadge}
                          </span>
                        </div>
                        <span className="text-[11px] font-semibold text-white/85">
                          Đã nghe {m.totalHours} giờ
                        </span>
                      </div>
                    </div>

                    <span className="relative z-10 badge-comic badge-comic-white text-[9px] font-black py-0.5 px-2 shrink-0">
                      {isVipAdmin ? 'ĐIỀU HÀNH' : 'VIP'}
                    </span>
                  </>
                );

                return (
                  <li key={m.userId || m.username}>
                    {hasProfileLink ? (
                      <Link
                        to={`/profile/${m.userId}`}
                        data-testid={`community-vip-user-card-${m.userId}`}
                        className="card-comic-sm relative overflow-hidden p-3.5 flex items-center justify-between gap-3 bg-cover bg-center hover:-translate-y-0.5 transition-all"
                        style={
                          m.coverUrl
                            ? { backgroundImage: `url(${m.coverUrl})` }
                            : undefined
                        }
                      >
                        {cardBody}
                      </Link>
                    ) : (
                      <div
                        className="card-comic-sm relative overflow-hidden p-3.5 flex items-center justify-between gap-3 bg-cover bg-center"
                        style={
                          m.coverUrl
                            ? { backgroundImage: `url(${m.coverUrl})` }
                            : undefined
                        }
                      >
                        {cardBody}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
    </div>
  );
};

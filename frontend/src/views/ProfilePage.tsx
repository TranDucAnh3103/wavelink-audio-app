'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Link, useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  UserX,
  ArrowLeft,
  ChevronLeft,
  Crown,
  Headphones,
  BookOpen,
  Disc3,
  Play,
  Smile,
  Sparkles,
  LogIn,
  UserPlus,
  Pencil,
  KeyRound,
  ChevronRight,
  LogOut,
  ReceiptText,
  QrCode,
  RefreshCw,
  Timer,
  CheckCircle2,
  Eye,
  X,
  Clock,
  UploadCloud,
  Flame,
  ImagePlus,
  EyeOff,
  Trash2,
  CheckSquare,
} from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { buildPlayerPath } from '@/lib/slug';
import { useRecentHistory } from '@/hooks/useHistory';
import {
  useAudios,
  useDeleteAudio,
  useImportQuota,
  useMarkAudioCompleted,
  useRemoveFromListeningHistory,
  useRemoveBatchFromListeningHistory,
  useToggleAudioVisibility,
} from '@/hooks/useAudio';
import { useMembershipOrders, useCancelMembershipOrder, useMyMembership } from '@/hooks/useMembership';
import { getOrderRemainingSeconds } from '@/services/membershipService';
import { useDelayedFallback } from '@/hooks/useDelayedFallback';
import { usePlayerStore } from '@/stores/playerStore';
import { OrderDetailModal } from '@/components/membership/OrderDetailModal';
import { PlanDetailModal } from '@/components/membership/PlanDetailModal';
import { SwipeableAudioCard } from '@/components/library/SwipeableAudioCard';
import { QuickEditAudioModal } from '@/components/library/QuickEditAudioModal';
import { resolveCardSwipeActions, type CardQuickAction } from '@/lib/audioCardActions';
import { CoverImageModal } from '@/components/profile/CoverImageModal';
import { validateCoverImageInput } from '@/lib/coverImage';
import { Modal } from '@/components/ui/Modal';
import { toast } from '@/components/ui/Toast';
import { Pagination } from '@/components/ui/Pagination';
import { LoadingState } from '@/components/common/LoadingState';
import { ProfileSkeleton } from '@/components/common/Skeletons';
import { DEFAULT_PAGE_SIZE } from '@/config/pagination';
import { formatVND } from '@/lib/utils';
import { api } from '@/services/api';
import { AudioItem, MembershipOrder, UserProfileData } from '@/types';

type ProfileContentTab = 'history' | 'uploads' | 'orders';
type HistoryStatusFilter = 'all' | 'listening' | 'completed';
type OrderStatusFilter = 'all' | 'pending' | 'paid' | 'other';

function parseProfileTabParam(value: string | null): ProfileContentTab {
  if (value === 'orders' || value === 'uploads' || value === 'history') {
    return value;
  }
  return 'history';
}

function getOrderHistoryStatusMeta(status: MembershipOrder['status']) {
  switch (status) {
    case 'PAID':
      return { label: 'ĐÃ THANH TOÁN', badgeClass: 'badge-comic-teal' };
    case 'REFUNDED':
      return { label: 'ĐÃ HOÀN TIỀN', badgeClass: 'badge-comic-purple' };
    case 'CANCELLED':
      return { label: 'ĐÃ HỦY', badgeClass: 'badge-comic-white' };
    case 'EXPIRED':
      return { label: 'HẾT HẠN', badgeClass: 'badge-comic-red' };
    case 'FAILED':
      return { label: 'THẤT BẠI', badgeClass: 'badge-comic-red' };
    default:
      return { label: status, badgeClass: 'badge-comic-yellow' };
  }
}

export const ProfilePage: React.FC = () => {
  const { id: paramId } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { user, isLive, logout, refreshUser, isLoading, isInitialized } = useAuthStore();
  const play = usePlayerStore((s) => s.play);

  const isViewingOther = Boolean(paramId && (!user?.id || String(user.id) !== String(paramId)));

  const activeContentTab = parseProfileTabParam(searchParams.get('tab'));
  const handleSelectContentTab = (tab: ProfileContentTab) => {
    const nextParams = new URLSearchParams(searchParams);
    if (tab === 'history') {
      nextParams.delete('tab');
    } else {
      nextParams.set('tab', tab);
    }
    setSearchParams(nextParams, { replace: true });
  };

  const { data: ordersData } = useMembershipOrders();
  const { data: myMembership } = useMyMembership();
  const cancelOrderMutation = useCancelMembershipOrder();
  const deleteAudioMutation = useDeleteAudio();
  const toggleVisibilityMutation = useToggleAudioVisibility();
  const markCompletedMutation = useMarkAudioCompleted();
  const removeHistoryMutation = useRemoveFromListeningHistory();
  const removeBatchHistoryMutation = useRemoveBatchFromListeningHistory();
  const [selectedOrderDetail, setSelectedOrderDetail] = useState<MembershipOrder | null>(null);
  const [isPlanDetailOpen, setIsPlanDetailOpen] = useState(false);
  const [openSwipeId, setOpenSwipeId] = useState<string | null>(null);
  const [editingAudio, setEditingAudio] = useState<AudioItem | null>(null);
  const [deletingAudio, setDeletingAudio] = useState<AudioItem | null>(null);
  const [isSelectingHistory, setIsSelectingHistory] = useState(false);
  const [selectedHistoryIds, setSelectedHistoryIds] = useState<Set<number>>(() => new Set());
  const [isConfirmDeleteHistoryOpen, setIsConfirmDeleteHistoryOpen] = useState(false);
  const [isCheckingOrder, setIsCheckingOrder] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const autoExpiredHandledRef = useRef<string | null>(null);

  useEffect(() => {
    if (!openSwipeId || typeof window === 'undefined') return;
    const handleScroll = () => setOpenSwipeId(null);
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest(`[data-swipe-card-id="${openSwipeId}"]`)) return;
      setOpenSwipeId(null);
    };
    window.addEventListener('scroll', handleScroll, { passive: true, capture: true });
    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      window.removeEventListener('scroll', handleScroll, true);
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [openSwipeId]);

  const [publicUser, setPublicUser] = useState<UserProfileData | null>(null);
  const [loadingPublicUser, setLoadingPublicUser] = useState<boolean>(false);

  useEffect(() => {
    if (isViewingOther && paramId) {
      setLoadingPublicUser(true);
      api.user
        .getUserProfile(paramId)
        .then((data) => setPublicUser(data))
        .catch(() => setPublicUser(null))
        .finally(() => setLoadingPublicUser(false));
    }
  }, [paramId, isViewingOther]);

  const { data: otherAudios = [], isLoading: loadingOtherAudios } = useAudios(
    isViewingOther && paramId ? { userId: paramId } : { status: '__none__' }
  );

  const { data: history = [] } = useRecentHistory();
  const { data: myAudios = [] } = useAudios(
    !isViewingOther && user?.id ? { userId: user.id } : { status: 'my' }
  );
  const { data: importQuota } = useImportQuota();

  const pageSize = DEFAULT_PAGE_SIZE;
  const [historyStatusFilter, setHistoryStatusFilter] = useState<HistoryStatusFilter>('all');
  const [historyPage, setHistoryPage] = useState(1);
  const [showAllHistory, setShowAllHistory] = useState(false);

  const filteredHistory = useMemo(() => {
    if (historyStatusFilter === 'listening') {
      return history.filter((item) => (item.progressPercent || 0) < 98);
    }
    if (historyStatusFilter === 'completed') {
      return history.filter((item) => (item.progressPercent || 0) >= 98);
    }
    return history;
  }, [history, historyStatusFilter]);

  const toggleHistorySelection = (audioId: number) => {
    setSelectedHistoryIds((prev) => {
      const next = new Set(prev);
      if (next.has(audioId)) {
        next.delete(audioId);
      } else {
        next.add(audioId);
      }
      return next;
    });
  };

  const allFilteredHistorySelected =
    filteredHistory.length > 0 &&
    filteredHistory.every((item) => selectedHistoryIds.has(Number(item.audioId)));

  const handleToggleSelectAllHistory = () => {
    if (allFilteredHistorySelected) {
      setSelectedHistoryIds(new Set());
    } else {
      setSelectedHistoryIds(new Set(filteredHistory.map((item) => Number(item.audioId))));
    }
  };

  const exitHistorySelectMode = () => {
    setIsSelectingHistory(false);
    setSelectedHistoryIds(new Set());
  };

  const totalHistoryPages = Math.max(1, Math.ceil(filteredHistory.length / pageSize));
  const safeHistoryPage = Math.min(Math.max(1, historyPage), totalHistoryPages);
  const paginatedHistory = filteredHistory.slice(
    (safeHistoryPage - 1) * pageSize,
    safeHistoryPage * pageSize
  );
  const displayedHistory = showAllHistory ? filteredHistory : paginatedHistory;

  const [uploadSearch, setUploadSearch] = useState('');
  const [myAudiosPage, setMyAudiosPage] = useState(1);

  useEffect(() => {
    setOpenSwipeId(null);
  }, [activeContentTab, historyPage, myAudiosPage]);
  const filteredMyAudios = useMemo(() => {
    const q = uploadSearch.trim().toLowerCase();
    if (!q) return myAudios;
    return myAudios.filter((a) => (a.title || '').toLowerCase().includes(q));
  }, [myAudios, uploadSearch]);
  const totalMyAudiosPages = Math.max(1, Math.ceil(filteredMyAudios.length / pageSize));
  const safeMyAudiosPage = Math.min(Math.max(1, myAudiosPage), totalMyAudiosPages);
  const paginatedMyAudios = filteredMyAudios.slice(
    (safeMyAudiosPage - 1) * pageSize,
    safeMyAudiosPage * pageSize
  );

  const [otherAudiosPage, setOtherAudiosPage] = useState(1);
  const totalOtherAudiosPages = Math.max(1, Math.ceil(otherAudios.length / pageSize));
  const safeOtherAudiosPage = Math.min(Math.max(1, otherAudiosPage), totalOtherAudiosPages);
  const paginatedOtherAudios = otherAudios.slice(
    (safeOtherAudiosPage - 1) * pageSize,
    safeOtherAudiosPage * pageSize
  );

  const [orderStatusFilter, setOrderStatusFilter] = useState<OrderStatusFilter>('all');
  const [ordersPage, setOrdersPage] = useState(1);

  const activePendingOrder = ordersData?.activePendingOrder || null;
  const allOrders = ordersData?.orders || [];
  const paidOrders = useMemo(() => allOrders.filter((o) => o.status === 'PAID'), [allOrders]);
  const nonPendingOrders = useMemo(
    () =>
      allOrders.filter(
        (o) => (!activePendingOrder || o.orderCode !== activePendingOrder.orderCode) && o.status !== 'PENDING'
      ),
    [allOrders, activePendingOrder]
  );
  const otherOrdersCount = useMemo(
    () => nonPendingOrders.filter((o) => o.status !== 'PAID').length,
    [nonPendingOrders]
  );
  const filteredOrderHistory = useMemo(() => {
    if (orderStatusFilter === 'pending') return [];
    if (orderStatusFilter === 'paid') return nonPendingOrders.filter((o) => o.status === 'PAID');
    if (orderStatusFilter === 'other') return nonPendingOrders.filter((o) => o.status !== 'PAID');
    return nonPendingOrders;
  }, [nonPendingOrders, orderStatusFilter]);

  const totalOrdersPages = Math.max(1, Math.ceil(filteredOrderHistory.length / pageSize));
  const safeOrdersPage = Math.min(Math.max(1, ordersPage), totalOrdersPages);
  const paginatedOrders = filteredOrderHistory.slice(
    (safeOrdersPage - 1) * pageSize,
    safeOrdersPage * pageSize
  );

  useEffect(() => {
    if (historyPage > totalHistoryPages) setHistoryPage(totalHistoryPages);
    if (myAudiosPage > totalMyAudiosPages) setMyAudiosPage(totalMyAudiosPages);
    if (otherAudiosPage > totalOtherAudiosPages) setOtherAudiosPage(totalOtherAudiosPages);
    if (ordersPage > totalOrdersPages) setOrdersPage(totalOrdersPages);
  }, [
    historyPage,
    totalHistoryPages,
    myAudiosPage,
    totalMyAudiosPages,
    otherAudiosPage,
    totalOtherAudiosPages,
    ordersPage,
    totalOrdersPages,
  ]);

  const [isEditNameOpen, setIsEditNameOpen] = useState(false);
  const [newUsername, setNewUsername] = useState(user?.username || '');

  const [isCoverOpen, setIsCoverOpen] = useState(false);
  const [coverInput, setCoverInput] = useState(user?.coverUrl || '');

  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState(false);
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const [isLogoutModalOpen, setIsLogoutModalOpen] = useState(false);

  const pendingRemainingSec = getOrderRemainingSeconds(activePendingOrder, nowMs);

  // Keep live countdown synced for active pending VIP order and auto-clean once when expired
  useEffect(() => {
    if (!activePendingOrder || activePendingOrder.status !== 'PENDING') {
      return;
    }
    setNowMs(Date.now());
    const timer = setInterval(() => {
      const nextNow = Date.now();
      setNowMs(nextNow);
      if (getOrderRemainingSeconds(activePendingOrder, nextNow) <= 0) {
        clearInterval(timer);
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [activePendingOrder]);

  useEffect(() => {
    if (!activePendingOrder || activePendingOrder.status !== 'PENDING' || pendingRemainingSec > 0) return;
    if (autoExpiredHandledRef.current === activePendingOrder.orderCode) return;
    autoExpiredHandledRef.current = activePendingOrder.orderCode;

    api.membership
      .getOrder(activePendingOrder.orderCode, isLive)
      .then(async (res) => {
        if (res?.status === 'PAID') {
          await refreshUser();
          toast.success('Thanh toán thành công! Gói VIP đã được kích hoạt.');
        } else if (!res || res.deleted || res.status === 'EXPIRED' || res.status === 'CANCELLED') {
          toast.info('Đơn hàng quá hạn thanh toán QR nên đã được tự động hủy và xóa khỏi lịch sử.');
        } else if (res.status === 'PENDING') {
          // Server still considers the order valid; reset handled guard and sync clock
          autoExpiredHandledRef.current = null;
          setNowMs(Date.now());
        }
      })
      .catch(() => {
        autoExpiredHandledRef.current = null;
      })
      .finally(() => {
        queryClient.invalidateQueries({ queryKey: ['membership-orders'] });
        queryClient.invalidateQueries({ queryKey: ['my-membership'] });
        queryClient.invalidateQueries({ queryKey: ['membership-packages'] });
      });
  }, [activePendingOrder, pendingRemainingSec, isLive, queryClient, refreshUser]);

  const handleCheckPendingOrder = async () => {
    if (!activePendingOrder) return;
    setIsCheckingOrder(true);
    try {
      const latest = await api.membership.getOrder(activePendingOrder.orderCode, isLive);
      if (latest?.status === 'PAID') {
        await refreshUser();
        queryClient.invalidateQueries({ queryKey: ['membership-orders'] });
        queryClient.invalidateQueries({ queryKey: ['my-membership'] });
        queryClient.invalidateQueries({ queryKey: ['membership-packages'] });
        toast.success('Thanh toán thành công! Quyền lợi VIP đã được kích hoạt.');
      } else if (!latest || latest.deleted || latest.status === 'EXPIRED' || latest.status === 'CANCELLED') {
        queryClient.invalidateQueries({ queryKey: ['membership-orders'] });
        queryClient.invalidateQueries({ queryKey: ['my-membership'] });
        toast.info('Đơn hàng đã hết hạn hoặc bị hủy và đã được xóa khỏi lịch sử.');
      } else {
        toast.info('Đơn hàng đang chờ bạn hoàn tất quét mã QR thanh toán.');
      }
    } catch {
      toast.error('Không thể kiểm tra trạng thái đơn hàng lúc này.');
    } finally {
      setIsCheckingOrder(false);
    }
  };

  const handleCancelPendingOrder = async () => {
    if (!activePendingOrder) return;
    try {
      const res = await cancelOrderMutation.mutateAsync(activePendingOrder.orderCode);
      if (res.alreadyPaid) {
        toast.success(res.message || 'Đơn hàng đã thanh toán thành công, tài khoản VIP đã được kích hoạt!');
      } else {
        toast.info('Đã hủy và xóa đơn hàng chưa thanh toán khỏi lịch sử.');
      }
    } catch {
      toast.error('Không thể hủy đơn hàng lúc này.');
    }
  };

  const formatCountdown = (sec: number) => {
    if (sec <= 0) return 'HẾT HẠN';
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const formatPaidDate = (value?: string | null) => {
    if (!value) return '—';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleString('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const isVipOrAdmin = user?.role === 'VIP' || user?.role === 'ADMIN';

  let vipCountdown = '';
  if (user?.role === 'VIP' && user?.vipExpiresAt) {
    const exp = new Date(user.vipExpiresAt);
    const diff = exp.getTime() - Date.now();
    if (diff > 0) {
      const days = Math.floor(diff / (1000 * 60 * 60 * 24));
      const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
      vipCountdown = `(Còn ${days} ngày ${hours} giờ)`;
    } else {
      vipCountdown = '(Đã hết hạn)';
    }
  }

  const handleUpdateName = async () => {
    if (!newUsername.trim()) {
      toast.error('Tên không được để trống');
      return false;
    }
    try {
      await api.user.updateProfile(newUsername.trim(), user?.email, isLive);
      await refreshUser();
      toast.success('Đã đổi tên thành công!');
      return true;
    } catch {
      toast.error('Lỗi cập nhật tên');
      return false;
    }
  };

  const handleUpdateCover = async (urlToSave?: string) => {
    const raw = urlToSave !== undefined ? urlToSave : coverInput;
    const check = validateCoverImageInput(raw, 'Hình nền');
    if (!check.ok) {
      toast.error(check.error || 'Hình nền không hợp lệ');
      return false;
    }
    const finalUrl = check.value ?? '';
    try {
      await api.user.updateProfile({ coverUrl: finalUrl }, undefined, isLive);
      await refreshUser();
      toast.success(finalUrl ? 'Đã cập nhật hình nền hồ sơ!' : 'Đã xóa hình nền hồ sơ!');
      setIsCoverOpen(false);
      return true;
    } catch (err: unknown) {
      toast.error((err as Error).message || 'Lỗi cập nhật hình nền');
      return false;
    }
  };

  const handleChangePassword = async () => {
    if (!oldPassword || !newPassword) {
      toast.error('Vui lòng nhập đầy đủ mật khẩu');
      return false;
    }
    try {
      await api.user.updatePassword(oldPassword, newPassword, isLive);
      toast.success('Đổi mật khẩu thành công!');
      return true;
    } catch {
      toast.error('Lỗi đổi mật khẩu');
      return false;
    }
  };

  const handleLogout = async () => {
    await logout();
    toast.info('Đã đăng xuất');
    navigate('/login');
  };

  const handleResumeHistory = async (
    audioId: number,
    pos: number,
    episodeId?: number,
    episodeNumber?: number
  ) => {
    const targetAudio = await api.audio.getAudioById(audioId, isLive);
    if (targetAudio) {
      const targetEp =
        targetAudio.episodes?.find(
          (e) =>
            (episodeId && e.id === episodeId) || (episodeNumber && e.episodeNumber === episodeNumber)
        ) ||
        targetAudio.episodes?.find(
          (e) =>
            e.id === targetAudio.currentEpisodeId ||
            e.episodeNumber === targetAudio.currentEpisodeNumber
        ) ||
        targetAudio.episodes?.[0];
      play(targetAudio, targetEp, pos > 0 ? pos : undefined);
      navigate(buildPlayerPath(targetAudio));
    }
  };

  const isOtherLoading = isViewingOther && loadingPublicUser && !publicUser;
  const isOwnProfileLoading =
    !isViewingOther &&
    !user &&
    (isLoading ||
      (!isInitialized &&
        Boolean(typeof localStorage !== 'undefined' && localStorage.getItem('auth_token'))));
  const showSkeletonFallback = useDelayedFallback(isOtherLoading || isOwnProfileLoading, 180);

  if (showSkeletonFallback) {
    return <ProfileSkeleton />;
  }

  if (isOtherLoading || isOwnProfileLoading) {
    return <div className="w-full max-w-5xl mx-auto px-4 md:px-6 min-h-[60vh]" />;
  }

  // ========================================================
  // 1. PUBLIC PROFILE (/profile/:id)
  // ========================================================
  if (isViewingOther) {
    if (!publicUser) {
      return (
        <div className="w-full max-w-md mx-auto flex flex-col items-center justify-center p-12 text-center gap-3 fade-in-comic">
          <div className="w-16 h-16 rounded-2xl border-2 border-[var(--border-ink)] bg-[var(--surface-muted)] flex items-center justify-center shadow-comic-sm">
            <UserX className="w-8 h-8 text-[var(--ink-muted)]" />
          </div>
          <h3 className="font-extrabold text-base text-[var(--ink-primary)] uppercase">
            Không tìm thấy người dùng
          </h3>
          <p className="text-xs text-[var(--ink-secondary)] font-semibold">
            Tài khoản này không tồn tại hoặc đã bị khóa.
          </p>
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="btn-comic btn-comic-primary text-xs py-2 px-4 mt-1"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Quay Lại</span>
          </button>
        </div>
      );
    }

    const isTargetVip = publicUser.role === 'VIP' || publicUser.membership === 'VIP';
    const isTargetAdmin = publicUser.role === 'ADMIN';

    return (
      <div className="w-full max-w-5xl mx-auto px-4 md:px-6 flex flex-col pb-36 md:pb-28 gap-4 pt-2 fade-in-comic">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="btn-comic text-xs py-1.5 px-3 self-start"
        >
          <ChevronLeft className="w-4 h-4" strokeWidth={2.5} />
          <span>Quay lại</span>
        </button>

        {/* Public Profile Card */}
        <div className="card-comic p-0 overflow-hidden flex flex-col">
          {/* Cover Header */}
          <div
            className="h-24 sm:h-32 w-full relative border-b-2 border-[var(--border-ink)] bg-gradient-to-r from-[#3A86FF]/25 via-[#FFE600]/45 to-[#8338EC]/25 bg-cover bg-center"
            style={
              publicUser.coverUrl ? { backgroundImage: `url(${publicUser.coverUrl})` } : undefined
            }
          >
            {publicUser.coverUrl && (
              <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-black/15 to-transparent" />
            )}
          </div>

          <div className="px-4 sm:px-6 pb-5 flex flex-col gap-4">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div className="flex items-end gap-3.5 min-w-0">
                <div
                  className={`relative -mt-10 sm:-mt-12 w-20 h-20 sm:w-24 sm:h-24 rounded-2xl border-[3px] border-[#111113] ring-4 ring-[var(--surface-card)] ${
                    isTargetAdmin
                      ? 'bg-[#E63946] text-white'
                      : isTargetVip
                        ? 'bg-[#8338EC] text-white'
                        : 'bg-[#FFE600] text-[#111113]'
                  } flex items-center justify-center font-black text-2xl sm:text-3xl shadow-comic shrink-0 overflow-hidden`}
                >
                  {publicUser.avatarUrl ? (
                    <img
                      src={publicUser.avatarUrl}
                      alt={publicUser.username}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    (publicUser.username || 'U').substring(0, 2).toUpperCase()
                  )}
                  {(isTargetVip || isTargetAdmin) && (
                    <span className="absolute bottom-1 right-1 w-6 h-6 rounded-lg bg-[#111113] border border-white/40 flex items-center justify-center text-[#FFE600] shadow">
                      <Crown className="w-3.5 h-3.5 fill-[#FFE600]" />
                    </span>
                  )}
                </div>

                <div className="flex flex-col min-w-0 pt-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="font-comic font-black text-lg sm:text-xl text-[var(--ink-primary)] truncate leading-tight">
                      {publicUser.username}
                    </h2>
                    <span
                      className={`badge-comic ${
                        isTargetAdmin
                          ? 'badge-comic-red'
                          : isTargetVip
                            ? 'badge-comic-purple'
                            : 'badge-comic-yellow'
                      } text-[9px] font-black`}
                    >
                      {publicUser.vipBadge}
                    </span>
                  </div>
                  <span className="text-xs font-semibold text-[var(--ink-muted)] truncate mt-0.5 font-mono">
                    Mã độc giả: #{publicUser.id}
                  </span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 pt-3 border-t-2 border-[var(--border-ink)]/15">
              <div className="card-comic-sm p-3 bg-[var(--surface-accent-soft)] flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl border-2 border-[#111113] bg-[#3A86FF] text-white flex items-center justify-center shrink-0">
                  <Headphones className="w-4 h-4" strokeWidth={2.5} />
                </div>
                <div className="flex flex-col min-w-0">
                  <span className="text-[10px] font-bold uppercase text-[var(--ink-secondary)]">
                    Đã cày truyện
                  </span>
                  <span className="font-black text-sm text-[var(--ink-primary)] tabular-nums">
                    {publicUser.totalHours} giờ
                  </span>
                </div>
              </div>

              <div className="card-comic-sm p-3 bg-[#E0F2FE] dark:bg-[#17253B] flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl border-2 border-[#111113] bg-[#2A9D8F] text-white flex items-center justify-center shrink-0">
                  <BookOpen className="w-4 h-4" strokeWidth={2.5} />
                </div>
                <div className="flex flex-col min-w-0">
                  <span className="text-[10px] font-bold uppercase text-[var(--ink-secondary)]">
                    Kho truyện chia sẻ
                  </span>
                  <span className="font-black text-sm text-[var(--ink-primary)] tabular-nums">
                    {publicUser.uploadCount} bộ
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Uploaded Audios by Target User */}
        <div className="card-comic p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between pb-2 border-b-2 border-[var(--border-ink)]">
            <div className="flex items-center gap-2">
              <Disc3 className="w-4 h-4 text-[#3A86FF]" strokeWidth={2.5} />
              <span className="font-extrabold text-xs sm:text-sm uppercase text-[var(--ink-primary)]">
                Truyện Đã Chia Sẻ ({otherAudios.length})
              </span>
            </div>
            {otherAudios.length > 0 && (
              <button
                type="button"
                onClick={() => navigate(`/library?userId=${publicUser.id}`)}
                className="badge-comic badge-comic-blue text-[9px] py-0.5 px-2 font-bold hover:opacity-90 cursor-pointer"
              >
                Xem trong Thư Viện →
              </button>
            )}
          </div>

          {loadingOtherAudios ? (
            <LoadingState message="Đang tải danh sách truyện..." />
          ) : otherAudios.length === 0 ? (
            <span className="text-xs font-semibold text-[var(--ink-muted)] py-6 text-center">
              Độc giả này chưa đăng tải bộ truyện nào lên cộng đồng.
            </span>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {paginatedOtherAudios.map((audio) => (
                  <article
                    key={audio.id}
                    className="card-comic-sm card-stretched p-2.5 bg-[var(--surface-elevated)] flex items-center justify-between gap-2.5 hover:bg-[var(--surface-muted)] transition-all group"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img
                        src={audio.thumbnailUrl || '/wavelink-icon.png'}
                        alt={audio.title}
                        loading="lazy"
                        decoding="async"
                        className="w-11 h-12 rounded-lg border border-[var(--border-ink)] object-cover shrink-0 bg-[#111113]"
                      />
                      <div className="flex flex-col min-w-0">
                        <Link
                          to={buildPlayerPath(audio)}
                          className="card-link font-extrabold text-xs text-[var(--ink-primary)] truncate leading-tight group-hover:text-[#3A86FF] transition-colors"
                        >
                          {audio.title}
                        </Link>
                        <span className="text-[10px] font-semibold text-[var(--ink-muted)] mt-0.5">
                          {audio.totalEpisodes || audio.episodes?.length || 1} Tập ·{' '}
                          {audio.formattedDuration || '24h 00m'}
                        </span>
                      </div>
                    </div>
                    <span
                      aria-hidden="true"
                      className="btn-comic btn-comic-primary text-[11px] py-1.5 px-3 shrink-0"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      <span>Nghe</span>
                    </span>
                  </article>
                ))}
              </div>

              {totalOtherAudiosPages > 1 && (
                <Pagination
                  currentPage={safeOtherAudiosPage}
                  totalPages={totalOtherAudiosPages}
                  totalItems={otherAudios.length}
                  pageSize={pageSize}
                  onPageChange={(p) => setOtherAudiosPage(p)}
                />
              )}
            </div>
          )}
        </div>
      </div>
    );
  }

  // ========================================================
  // 2. GUEST PROFILE VIEW
  // ========================================================
  if (user?.isGuest) {
    return (
      <div className="w-full max-w-4xl mx-auto px-4 md:px-6 flex flex-col pb-36 md:pb-28 gap-4 pt-2 fade-in-comic">
        <div className="card-comic p-4 md:p-5 flex flex-col gap-3">
          <div className="flex items-center gap-3.5">
            <div className="w-16 h-16 rounded-2xl border-2 border-[#111113] bg-[#FFE600] text-[#111113] flex items-center justify-center shadow-comic-sm shrink-0">
              <Smile className="w-8 h-8" strokeWidth={2.25} />
            </div>

            <div className="flex flex-col min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-extrabold text-base md:text-lg text-[var(--ink-primary)] truncate leading-tight">
                  Khách Nghe Thử
                </h2>
                <span className="badge-comic badge-comic-yellow text-[9px] font-black">
                  CHƯA ĐĂNG NHẬP
                </span>
              </div>
              <span className="text-xs font-semibold text-[var(--ink-muted)] truncate mt-0.5">
                Chế độ khách vãng lai · Chưa có tài khoản
              </span>
              <div className="flex items-center gap-1.5 mt-1.5">
                <span className="badge-comic badge-comic-white text-[9px] py-0.5 px-1.5 font-bold">
                  Trạng thái: <strong>Khách vãng lai</strong>
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="card-comic p-4 md:p-5 bg-[#FFE600] text-[#111113] flex flex-col gap-3 border-2 border-[#111113]">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl border-2 border-[#111113] bg-white flex items-center justify-center shadow-comic-sm shrink-0">
              <Sparkles className="w-5 h-5 text-[#E63946]" strokeWidth={2.5} />
            </div>
            <div className="flex flex-col min-w-0">
              <span className="font-extrabold text-sm uppercase text-[#111113] leading-tight">
                Đăng Nhập / Tạo Tài Khoản
              </span>
              <span className="text-xs font-bold text-[#111113]/80 leading-tight mt-0.5">
                Đăng nhập để giữ lại toàn bộ lịch sử nghe và tiến trình khi đổi thiết bị!
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => navigate('/login')}
              className="btn-comic btn-comic-primary text-xs py-2.5 font-black"
            >
              <LogIn className="w-4 h-4" strokeWidth={2.5} />
              <span>Đăng Nhập</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/register')}
              className="btn-comic text-xs py-2.5 font-black bg-white text-[#111113] hover:bg-gray-100 border-[#111113]"
            >
              <UserPlus className="w-4 h-4" strokeWidth={2.5} />
              <span>Đăng Ký Mới</span>
            </button>
          </div>
        </div>

        {history.length > 0 && (
          <div className="card-comic p-4 flex flex-col gap-3">
            <div className="flex items-center justify-between pb-2 border-b-2 border-[var(--border-ink)] gap-2 flex-wrap">
              <span className="font-extrabold text-xs uppercase text-[var(--ink-primary)]">
                Tiến Trình Nghe Tạm Trong Phiên
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <span className="badge-comic badge-comic-yellow text-[9px] font-black">
                  {history.length} BỘ TRUYỆN
                </span>
                {history.length > pageSize && (
                  <button
                    type="button"
                    data-testid="profile-toggle-all-history-btn"
                    onClick={() => setShowAllHistory((prev) => !prev)}
                    className="text-[11px] font-extrabold text-[#3A86FF] hover:underline cursor-pointer"
                  >
                    {showAllHistory ? 'Thu gọn' : 'Xem tất cả'}
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {displayedHistory.map((item) => {
                const progress = item.progressPercent || 0;
                const title = item.title || 'Truyện Audio';
                const epTitle = item.currentEpisodeTitle || 'Tập 1';
                const pos = item.formattedPosition || '00:00:00';

                return (
                  <article
                    key={`${item.audioId}-${item.episodeId}`}
                    className="card-comic-sm card-stretched p-3 bg-[var(--surface-elevated)] flex flex-col gap-2 hover:bg-[var(--surface-muted)] transition-all group"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={item.thumbnailUrl || '/wavelink-icon.png'}
                          alt={title}
                          loading="lazy"
                          decoding="async"
                          className="w-12 h-14 rounded-lg border border-[var(--border-ink)] object-cover shrink-0 bg-[#FFE600]"
                          onError={(e) => {
                            (e.currentTarget as HTMLImageElement).src = '/wavelink-icon.png';
                          }}
                        />
                        <div className="flex flex-col min-w-0">
                          <Link
                            to={buildPlayerPath({ id: item.audioId, title })}
                            className="card-link font-extrabold text-xs text-[var(--ink-primary)] truncate leading-tight group-hover:text-[#3A86FF] transition-colors"
                          >
                            {title}
                          </Link>
                          <span className="text-[11px] font-semibold text-[var(--ink-secondary)] truncate mt-0.5">
                            {epTitle} · Mốc: <strong>{pos}</strong>
                          </span>
                          <span className="text-[10px] font-mono text-[var(--ink-muted)]">
                            Đã nghe:{' '}
                            {Math.max(
                              1,
                              Math.round((item.totalDurationListened || item.durationListened || 60) / 60)
                            )}{' '}
                            phút (Lưu tạm)
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleResumeHistory(
                            item.audioId,
                            item.lastPositionSeconds || 0,
                            item.currentEpisodeId,
                            item.currentEpisodeNumber
                          );
                        }}
                        className="btn-comic btn-comic-primary text-[10px] py-1.5 px-3 shrink-0"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        <span>Nghe tiếp</span>
                      </button>
                    </div>
                    <div className="w-full bg-[var(--surface-muted)] h-1.5 rounded-full border border-[var(--border-ink)] overflow-hidden">
                      <div className="h-full bg-[#3A86FF]" style={{ width: `${progress}%` }} />
                    </div>
                  </article>
                );
              })}
            </div>

            {!showAllHistory && totalHistoryPages > 1 && (
              <Pagination
                currentPage={safeHistoryPage}
                totalPages={totalHistoryPages}
                totalItems={history.length}
                pageSize={pageSize}
                onPageChange={(p) => setHistoryPage(p)}
              />
            )}
          </div>
        )}
      </div>
    );
  }

  // ========================================================
  // 3. AUTHENTICATED USER PROFILE VIEW
  // ========================================================
  const totalListenedSec = history.reduce(
    (sum, item) => sum + Math.max(0, Number(item.totalDurationListened || item.durationListened || 0)),
    0
  );
  const totalHoursText =
    totalListenedSec >= 3600
      ? `${Math.round((totalListenedSec / 3600) * 10) / 10} giờ`
      : totalListenedSec >= 60
        ? `${Math.round(totalListenedSec / 60)} phút`
        : '0 phút';
  const quotaUsed = importQuota?.todayImportCount ?? 0;
  const quotaMax = importQuota?.maxImportsPerDay ?? 5;
  const quotaPct = isVipOrAdmin ? 100 : Math.min(100, Math.round((quotaUsed / Math.max(1, quotaMax)) * 100));

  return (
    <div className="w-full max-w-5xl mx-auto px-4 md:px-6 flex flex-col pb-36 md:pb-28 gap-4 pt-2 fade-in-comic">
      {/* 1. Profile Hero Card with Clean Cover + Overlapping Avatar */}
      <div className="card-comic p-0 overflow-hidden flex flex-col">
        {/* Top Cover Banner */}
        <div
          className={`h-24 sm:h-32 w-full relative border-b-2 border-[var(--border-ink)] bg-cover bg-center ${
            user?.coverUrl
              ? ''
              : 'bg-gradient-to-r from-[#FFE600]/80 via-[#F4A261]/50 to-[#3A86FF]/40 dark:from-[#2F2614] dark:via-[#261F38] dark:to-[#17253B]'
          }`}
          style={user?.coverUrl ? { backgroundImage: `url(${user.coverUrl})` } : undefined}
        >
          {user?.coverUrl && (
            <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-black/15 to-transparent" />
          )}
          <div className="absolute top-3 right-3 flex items-center gap-1.5 z-10">
            <button
              type="button"
              data-testid="profile-edit-cover-btn"
              onClick={() => {
                setCoverInput(user?.coverUrl || '');
                setIsCoverOpen(true);
              }}
              className="btn-comic text-[10px] py-1 px-2.5 bg-white/95 text-[#111113] font-black shadow-comic-sm"
            >
              <ImagePlus className="w-3.5 h-3.5" />
              <span>Đổi Hình Nền</span>
            </button>
            <span
              className={`badge-comic ${
                user?.role === 'ADMIN'
                  ? 'badge-comic-red'
                  : user?.role === 'VIP'
                    ? 'badge-comic-purple'
                    : 'badge-comic-yellow'
              } text-[10px] font-black shadow-comic-sm`}
            >
              {user?.role === 'VIP' && <Crown className="w-3 h-3 text-[#FFE600] mr-1" />}
              {user?.role || 'USER'}
            </span>
          </div>
        </div>

        <div className="px-4 sm:px-6 pb-5 flex flex-col gap-4">
          {/* Identity + Desktop Quick Actions Row */}
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-3.5">
            <div className="flex items-end gap-3.5 min-w-0">
              <div
                className={`relative -mt-10 sm:-mt-12 w-20 h-20 sm:w-24 sm:h-24 rounded-2xl border-[3px] border-[#111113] ring-4 ring-[var(--surface-card)] ${
                  user?.role === 'ADMIN'
                    ? 'bg-[#E63946] text-white'
                    : user?.role === 'VIP'
                      ? 'bg-[#8338EC] text-white'
                      : 'bg-[#FFE600] text-[#111113]'
                } flex items-center justify-center font-black text-2xl sm:text-3xl shadow-comic shrink-0 overflow-hidden`}
              >
                {user?.avatarUrl ? (
                  <img
                    src={user.avatarUrl}
                    alt={user.username}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  (user?.username || 'K').substring(0, 2).toUpperCase()
                )}
                {isVipOrAdmin && (
                  <span className="absolute bottom-1 right-1 w-6 h-6 rounded-lg bg-[#111113] border border-white/40 flex items-center justify-center text-[#FFE600] shadow">
                    <Crown className="w-3.5 h-3.5 fill-[#FFE600]" />
                  </span>
                )}
              </div>

              <div className="flex flex-col min-w-0 pt-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="font-comic font-black text-lg sm:text-2xl text-[var(--ink-primary)] truncate leading-tight">
                    {user?.username || 'Khách'}
                  </h2>
                  <span
                    className={`badge-comic ${
                      user?.role === 'VIP' ? 'badge-comic-purple' : 'badge-comic-white'
                    } text-[9px] py-0.5 px-2 font-bold inline-flex items-center gap-1`}
                  >
                    {user?.role === 'VIP' && <Crown className="w-3 h-3 text-[#FFE600]" />}
                    <span>
                      Hội viên:{' '}
                      <strong>
                        {user?.role === 'VIP' ? (myMembership?.planName || 'VIP') : user?.role === 'ADMIN' ? 'ADMIN' : 'FREE'}
                      </strong>{' '}
                      {vipCountdown}
                    </span>
                  </span>
                  <button
                    type="button"
                    data-testid="profile-plan-detail-btn"
                    onClick={() => setIsPlanDetailOpen(true)}
                    className="badge-comic badge-comic-yellow text-[9px] py-0.5 px-2 font-black hover:opacity-90 cursor-pointer"
                  >
                    Chi tiết gói hiện tại
                  </button>
                </div>
                <span className="text-xs font-semibold text-[var(--ink-muted)] truncate mt-0.5">
                  {user?.email || (user?.isGuest ? 'Khách vãng lai' : 'Chưa có email')}
                </span>
              </div>
            </div>

            {/* Quick Account Actions */}
            <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setNewUsername(user?.username || '');
                  setIsEditNameOpen(true);
                }}
                className="btn-comic text-[11px] sm:text-xs py-1.5 px-3 justify-center whitespace-nowrap"
              >
                <Pencil className="w-3.5 h-3.5 shrink-0" />
                <span>Sửa Tên</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOldPassword('');
                  setNewPassword('');
                  setIsChangePasswordOpen(true);
                }}
                className="btn-comic text-[11px] sm:text-xs py-1.5 px-3 justify-center whitespace-nowrap"
              >
                <KeyRound className="w-3.5 h-3.5 shrink-0" />
                <span>Đổi Mật Khẩu</span>
              </button>
              <button
                type="button"
                onClick={() => setIsLogoutModalOpen(true)}
                className="btn-comic btn-comic-red text-[11px] sm:text-xs py-1.5 px-3 justify-center whitespace-nowrap col-span-2 sm:col-span-1"
              >
                <LogOut className="w-3.5 h-3.5 shrink-0" />
                <span>Đăng Xuất Tài Khoản</span>
              </button>
            </div>
          </div>

          {/* 4-Card Bento KPI Row */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 pt-3 border-t-2 border-[var(--border-ink)]/15">
            <div className="card-comic-sm p-3 bg-[var(--surface-elevated)] flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl border-2 border-[#111113] bg-[#3A86FF] text-white flex items-center justify-center shrink-0 shadow-comic-sm">
                <Clock className="w-4 h-4" strokeWidth={2.5} />
              </div>
              <div className="flex flex-col min-w-0">
                <span className="text-[10px] font-bold uppercase text-[var(--ink-muted)] truncate">
                  Thời lượng đã cày
                </span>
                <span className="font-black text-sm text-[var(--ink-primary)] tabular-nums">
                  {totalHoursText}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => handleSelectContentTab('history')}
              className="card-comic-sm p-3 bg-[var(--surface-elevated)] hover:bg-[var(--surface-muted)] flex items-center gap-2.5 text-left transition-colors cursor-pointer"
            >
              <div className="w-9 h-9 rounded-xl border-2 border-[#111113] bg-[#FFE600] text-[#111113] flex items-center justify-center shrink-0 shadow-comic-sm">
                <Flame className="w-4 h-4" strokeWidth={2.5} />
              </div>
              <div className="flex flex-col min-w-0">
                <span className="text-[10px] font-bold uppercase text-[var(--ink-muted)] truncate">
                  Đang theo dõi
                </span>
                <span className="font-black text-sm text-[var(--ink-primary)] tabular-nums">
                  {history.length} bộ
                </span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => handleSelectContentTab('uploads')}
              className="card-comic-sm p-3 bg-[var(--surface-elevated)] hover:bg-[var(--surface-muted)] flex items-center gap-2.5 text-left transition-colors cursor-pointer"
            >
              <div className="w-9 h-9 rounded-xl border-2 border-[#111113] bg-[#2A9D8F] text-white flex items-center justify-center shrink-0 shadow-comic-sm">
                <BookOpen className="w-4 h-4" strokeWidth={2.5} />
              </div>
              <div className="flex flex-col min-w-0">
                <span className="text-[10px] font-bold uppercase text-[var(--ink-muted)] truncate">
                  Truyện đã nhập
                </span>
                <span className="font-black text-sm text-[var(--ink-primary)] tabular-nums">
                  {myAudios.length} bộ
                </span>
              </div>
            </button>

            <div className="card-comic-sm p-3 bg-[var(--surface-accent-soft)] flex flex-col justify-center gap-1.5">
              <div className="flex items-center justify-between gap-1 text-[10px] font-bold text-[var(--ink-primary)]">
                <span className="inline-flex items-center gap-1 uppercase text-[var(--ink-secondary)] truncate">
                  <UploadCloud className="w-3.5 h-3.5 text-[#3A86FF] shrink-0" />
                  Hạn mức Import
                </span>
                <span className="font-black tabular-nums shrink-0">
                  {isVipOrAdmin ? 'Không giới hạn' : `${quotaUsed}/${quotaMax}`}
                </span>
              </div>
              <div className="w-full bg-[var(--surface-card)] h-2 rounded-full border border-[var(--border-ink)] overflow-hidden">
                <div
                  className="h-full bg-[#3A86FF] transition-all duration-300"
                  style={{ width: `${quotaPct}%` }}
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* VIP Upgrade Banner */}
      {!isVipOrAdmin && (
        <div
          onClick={() => navigate('/membership')}
          className="card-comic p-4 bg-gradient-to-r from-[#8338EC] to-[#5E23B8] text-white flex items-center justify-between cursor-pointer border-2 border-[#111113] card-comic-interactive"
        >
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl border-2 border-[#111113] bg-[#FFE600] text-[#111113] flex items-center justify-center shrink-0 shadow-comic-sm">
              <Crown className="w-5 h-5 fill-current" strokeWidth={2.5} />
            </div>
            <div className="flex flex-col">
              <span className="font-extrabold text-xs sm:text-sm uppercase text-white">
                Nâng Cấp Gói VIP
              </span>
              <span className="text-[11px] font-semibold text-white/90">
                Mở khóa truyện độc quyền &amp; Không giới hạn import YouTube mỗi ngày
              </span>
            </div>
          </div>
          <ChevronRight className="w-5 h-5 shrink-0" strokeWidth={2.5} />
        </div>
      )}

      {/* Sub-Tabs Navigation for History, Uploads & Orders */}
      <nav
        aria-label="Danh mục trang cá nhân"
        data-testid="profile-content-tabs"
        className="card-comic p-2 flex items-center gap-2 overflow-x-auto no-scrollbar"
      >
        <button
          type="button"
          data-testid="profile-tab-history"
          aria-pressed={activeContentTab === 'history'}
          onClick={() => handleSelectContentTab('history')}
          className={`btn-comic text-xs py-2 px-3.5 min-h-[40px] whitespace-nowrap shrink-0 flex-1 sm:flex-initial justify-center ${
            activeContentTab === 'history' ? 'btn-comic-yellow font-black' : 'bg-[var(--surface-elevated)]'
          }`}
        >
          <Headphones className="w-4 h-4 shrink-0" strokeWidth={2.5} />
          <span>Nhật ký cày truyện</span>
          <span className="badge-comic badge-comic-white text-[9px] py-0 px-1.5 font-black tabular-nums">
            {history.length}
          </span>
        </button>

        <button
          type="button"
          data-testid="profile-tab-uploads"
          aria-pressed={activeContentTab === 'uploads'}
          onClick={() => handleSelectContentTab('uploads')}
          className={`btn-comic text-xs py-2 px-3.5 min-h-[40px] whitespace-nowrap shrink-0 flex-1 sm:flex-initial justify-center ${
            activeContentTab === 'uploads' ? 'btn-comic-yellow font-black' : 'bg-[var(--surface-elevated)]'
          }`}
        >
          <Disc3 className="w-4 h-4 shrink-0" strokeWidth={2.5} />
          <span>Truyện do bạn nhập</span>
          <span className="badge-comic badge-comic-white text-[9px] py-0 px-1.5 font-black tabular-nums">
            {myAudios.length}
          </span>
        </button>

        <button
          type="button"
          data-testid="profile-tab-orders"
          aria-pressed={activeContentTab === 'orders'}
          onClick={() => handleSelectContentTab('orders')}
          className={`btn-comic text-xs py-2 px-3.5 min-h-[40px] whitespace-nowrap shrink-0 flex-1 sm:flex-initial justify-center ${
            activeContentTab === 'orders' ? 'btn-comic-yellow font-black' : 'bg-[var(--surface-elevated)]'
          }`}
        >
          <ReceiptText className="w-4 h-4 shrink-0" strokeWidth={2.5} />
          <span>Lịch sử đơn hàng</span>
          <span
            className={`badge-comic ${
              activePendingOrder ? 'badge-comic-red' : 'badge-comic-white'
            } text-[9px] py-0 px-1.5 font-black tabular-nums`}
          >
            {allOrders.length}
          </span>
        </button>
      </nav>

      {/* Active Tab Content */}
      {activeContentTab === 'history' && (
        <div
          className="card-comic p-4 flex flex-col gap-3"
          data-testid="profile-history-section"
        >
          <div className="flex items-center justify-between pb-2.5 border-b-2 border-[var(--border-ink)]/15 gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg border-2 border-[#111113] bg-[#FFE600] text-[#111113] flex items-center justify-center shrink-0">
                <Headphones className="w-3.5 h-3.5" strokeWidth={2.5} />
              </div>
              <span className="font-extrabold text-xs sm:text-sm uppercase text-[var(--ink-primary)]">
                Nhật Ký Cày Truyện Của Bạn
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <span className="badge-comic badge-comic-yellow text-[9px] font-black">
                {history.length} BỘ TRUYỆN
              </span>
              {history.length > 0 && (
                <button
                  type="button"
                  data-testid="history-select-mode-btn"
                  onClick={() => {
                    if (isSelectingHistory) {
                      exitHistorySelectMode();
                    } else {
                      setOpenSwipeId(null);
                      setIsSelectingHistory(true);
                    }
                  }}
                  className={`btn-comic text-[11px] py-1 px-2.5 flex items-center gap-1 cursor-pointer ${
                    isSelectingHistory ? 'btn-comic-yellow font-black' : 'bg-[var(--surface-elevated)]'
                  }`}
                >
                  <CheckSquare className="w-3.5 h-3.5 shrink-0" strokeWidth={2.5} />
                  <span>{isSelectingHistory ? 'Hủy chọn' : 'Chọn xóa'}</span>
                </button>
              )}
              {filteredHistory.length > pageSize && (
                <button
                  type="button"
                  data-testid="profile-toggle-all-history-btn"
                  onClick={() => setShowAllHistory((prev) => !prev)}
                  className="text-[11px] font-extrabold text-[#3A86FF] hover:underline cursor-pointer"
                >
                  {showAllHistory ? 'Thu gọn' : 'Xem tất cả'}
                </button>
              )}
            </div>
          </div>

          {history.length > 0 && isSelectingHistory && (
            <div
              data-testid="history-bulk-action-bar"
              className="card-comic-sm p-2.5 bg-[var(--surface-accent-soft)] flex items-center justify-between gap-2 flex-wrap"
            >
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  data-testid="history-select-all-btn"
                  onClick={handleToggleSelectAllHistory}
                  className="btn-comic text-[11px] py-1 px-2.5 bg-[var(--surface-card)] cursor-pointer"
                >
                  {allFilteredHistorySelected
                    ? `Bỏ chọn tất cả (${filteredHistory.length})`
                    : `Chọn tất cả (${filteredHistory.length})`}
                </button>
                <span className="text-xs font-bold text-[var(--ink-primary)] tabular-nums">
                  Đã chọn {selectedHistoryIds.size}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  data-testid="history-delete-selected-btn"
                  disabled={selectedHistoryIds.size === 0 || removeBatchHistoryMutation.isPending}
                  onClick={() => setIsConfirmDeleteHistoryOpen(true)}
                  className="btn-comic btn-comic-red text-[11px] py-1 px-2.5 flex items-center gap-1 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" strokeWidth={2.5} />
                  <span>
                    {removeBatchHistoryMutation.isPending
                      ? 'Đang xóa...'
                      : `Xóa đã chọn (${selectedHistoryIds.size})`}
                  </span>
                </button>
              </div>
            </div>
          )}

          {history.length > 0 && (
            <div
              data-testid="profile-history-filter-tabs"
              className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
            >
              {(
                [
                  { id: 'all', label: `Tất cả (${history.length})` },
                  {
                    id: 'listening',
                    label: `Đang nghe (${history.filter((i) => (i.progressPercent || 0) < 98).length})`,
                  },
                  {
                    id: 'completed',
                    label: `Đã xong (${history.filter((i) => (i.progressPercent || 0) >= 98).length})`,
                  },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setHistoryStatusFilter(f.id);
                    setHistoryPage(1);
                    setShowAllHistory(false);
                    setSelectedHistoryIds(new Set());
                  }}
                  className={`btn-comic text-[11px] py-1 px-2.5 whitespace-nowrap shrink-0 ${
                    historyStatusFilter === f.id
                      ? 'btn-comic-primary font-black'
                      : 'bg-[var(--surface-elevated)]'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          )}

          {filteredHistory.length === 0 ? (
            <div className="py-8 flex flex-col items-center gap-2 text-center">
              <span className="text-xs font-semibold text-[var(--ink-muted)]">
                {history.length === 0
                  ? 'Chưa có nhật ký nghe nào'
                  : 'Không có truyện phù hợp với bộ lọc này'}
              </span>
              <button
                type="button"
                onClick={() =>
                  history.length === 0 ? navigate('/library') : setHistoryStatusFilter('all')
                }
                className="btn-comic btn-comic-yellow text-[11px] py-1.5 px-3"
              >
                {history.length === 0 ? 'Khám phá thư viện' : 'Xem tất cả nhật ký'}
              </button>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {displayedHistory.map((item) => {
                  const progress = Math.min(100, Math.round((item.progressPercent || 0) * 100) / 100);
                  const title = item.title || 'Truyện Audio';
                  const epTitle = item.currentEpisodeTitle || 'Tập 1';
                  const pos = item.formattedPosition || '00:00:00';
                  const matchedOwned = myAudios.find((m) => Number(m.id) === Number(item.audioId));
                  const historyPseudoAudio: AudioItem = matchedOwned || {
                    id: item.audioId,
                    youtubeVideoId: '',
                    youtubeUrl: '',
                    title,
                    author: '',
                    categoryId: 0,
                    thumbnailUrl: item.thumbnailUrl || '',
                    totalDurationSeconds: item.totalDurationListened || item.durationListened || 0,
                    totalEpisodes: 1,
                    progressPercent: progress,
                    completedAll: progress >= 98,
                  };
                  const swipeActions = resolveCardSwipeActions({
                    context: progress >= 98 ? 'completed' : 'history',
                    audio: historyPseudoAudio,
                    user,
                  });
                  const swipeKey = `hist-${item.audioId}`;
                  const isSelected = selectedHistoryIds.has(Number(item.audioId));

                  return (
                    <SwipeableAudioCard
                      key={`${item.audioId}-${item.episodeId}`}
                      audioId={swipeKey}
                      actions={isSelectingHistory ? [] : swipeActions}
                      isOpen={openSwipeId === swipeKey}
                      onOpenChange={(open) => setOpenSwipeId(open ? swipeKey : null)}
                      onAction={async (action: CardQuickAction) => {
                        if (action.key === 'edit' && matchedOwned) {
                          setEditingAudio(matchedOwned);
                        } else if (action.key === 'mark_completed' || action.key === 'unmark_completed') {
                          try {
                            await markCompletedMutation.mutateAsync({
                              audioId: item.audioId,
                              completed: action.key === 'mark_completed',
                            });
                            toast.success(
                              action.key === 'mark_completed'
                                ? 'Đã đánh dấu hoàn thành toàn bộ truyện'
                                : 'Đã bỏ đánh dấu hoàn thành'
                            );
                          } catch {
                            toast.error('Không thể cập nhật trạng thái hoàn thành');
                          }
                        } else if (action.key === 'remove_history') {
                          try {
                            await removeHistoryMutation.mutateAsync(item.audioId);
                            toast.success('Đã xóa khỏi nhật ký nghe của bạn');
                          } catch {
                            toast.error('Không thể xóa khỏi lịch sử');
                          }
                        }
                      }}
                    >
                    <article
                      className={`card-comic-sm card-stretched p-3 bg-[var(--surface-elevated)] flex flex-col gap-2 hover:bg-[var(--surface-muted)] transition-colors group ${
                        isSelected ? 'ring-2 ring-[#E63946] bg-[#FFF1F2] dark:bg-[#3A1D22]' : ''
                      }`}
                    >
                      <div className="flex items-center justify-between gap-3">
                        {isSelectingHistory ? (
                          <label
                            htmlFor={`history-select-checkbox-${item.audioId}`}
                            className="flex items-center gap-3 min-w-0 flex-1 cursor-pointer"
                          >
                            <input
                              id={`history-select-checkbox-${item.audioId}`}
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => toggleHistorySelection(Number(item.audioId))}
                              aria-label={`Chọn ${title} để xóa`}
                              data-testid={`history-select-checkbox-${item.audioId}`}
                              className="w-5 h-5 accent-[#E63946] shrink-0 cursor-pointer"
                            />
                            <img
                              src={item.thumbnailUrl || '/wavelink-icon.png'}
                              alt={title}
                              loading="lazy"
                              decoding="async"
                              className="w-12 h-14 rounded-lg border-2 border-[var(--border-ink)] object-cover shrink-0 bg-[#FFE600]"
                              onError={(e) => {
                                (e.currentTarget as HTMLImageElement).src = '/wavelink-icon.png';
                              }}
                            />
                            <div className="flex flex-col min-w-0">
                              <span className="font-extrabold text-xs text-[var(--ink-primary)] truncate leading-tight">
                                {title}
                              </span>
                              <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                                <span className="text-[11px] font-semibold text-[var(--ink-secondary)] truncate">
                                  {epTitle} · Mốc: <strong>{pos}</strong>
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 mt-0.5">
                                <span className="badge-comic badge-comic-yellow text-[8px] py-0 px-1.5 font-mono font-black">
                                  {progress}%
                                </span>
                                <span className="text-[10px] font-mono text-[var(--ink-muted)]">
                                  Đã nghe:{' '}
                                  {Math.max(
                                    1,
                                    Math.round(
                                      (item.totalDurationListened || item.durationListened || 60) / 60
                                    )
                                  )}{' '}
                                  phút
                                </span>
                              </div>
                            </div>
                          </label>
                        ) : (
                          <div className="flex items-center gap-3 min-w-0">
                            <img
                              src={item.thumbnailUrl || '/wavelink-icon.png'}
                              alt={title}
                              loading="lazy"
                              decoding="async"
                              className="w-12 h-14 rounded-lg border-2 border-[var(--border-ink)] object-cover shrink-0 bg-[#FFE600]"
                              onError={(e) => {
                                (e.currentTarget as HTMLImageElement).src = '/wavelink-icon.png';
                              }}
                            />
                            <div className="flex flex-col min-w-0">
                              <Link
                                to={buildPlayerPath({ id: item.audioId, title })}
                                className="card-link font-extrabold text-xs text-[var(--ink-primary)] truncate leading-tight group-hover:text-[#3A86FF] transition-colors"
                              >
                                {title}
                              </Link>
                              <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                                <span className="text-[11px] font-semibold text-[var(--ink-secondary)] truncate">
                                  {epTitle} · Mốc: <strong>{pos}</strong>
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 mt-0.5">
                                <span className="badge-comic badge-comic-yellow text-[8px] py-0 px-1.5 font-mono font-black">
                                  {progress}%
                                </span>
                                <span className="text-[10px] font-mono text-[var(--ink-muted)]">
                                  Đã nghe:{' '}
                                  {Math.max(
                                    1,
                                    Math.round(
                                      (item.totalDurationListened || item.durationListened || 60) / 60
                                    )
                                  )}{' '}
                                  phút
                                </span>
                              </div>
                            </div>
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleResumeHistory(
                              item.audioId,
                              item.lastPositionSeconds || 0,
                              item.currentEpisodeId,
                              item.currentEpisodeNumber
                            );
                          }}
                          className="btn-comic btn-comic-primary text-[10px] py-1.5 px-3 shrink-0"
                        >
                          <Play className="w-3 h-3 fill-current" />
                          <span>Nghe tiếp</span>
                        </button>
                      </div>
                      <div className="w-full bg-[var(--surface-muted)] h-1.5 rounded-full border border-[var(--border-ink)] overflow-hidden">
                        <div className="h-full bg-[#3A86FF]" style={{ width: `${progress}%` }} />
                      </div>
                    </article>
                    </SwipeableAudioCard>
                  );
                })}
              </div>

              {!showAllHistory && (
                <Pagination
                  currentPage={safeHistoryPage}
                  totalPages={totalHistoryPages}
                  totalItems={filteredHistory.length}
                  pageSize={pageSize}
                  onPageChange={(p) => setHistoryPage(p)}
                />
              )}
            </>
          )}
        </div>
      )}

      {activeContentTab === 'uploads' && (
        <div
          className="card-comic p-4 flex flex-col gap-3"
          data-testid="profile-uploads-section"
        >
          <div className="flex items-center justify-between pb-2.5 border-b-2 border-[var(--border-ink)]/15 gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg border-2 border-[#111113] bg-[#2A9D8F] text-white flex items-center justify-center shrink-0">
                <Disc3 className="w-3.5 h-3.5" strokeWidth={2.5} />
              </div>
              <span className="font-extrabold text-xs sm:text-sm uppercase text-[var(--ink-primary)]">
                Truyện Do Bạn Nhập
              </span>
              <span className="badge-comic badge-comic-teal text-[9px] font-black">
                {myAudios.length} BỘ
              </span>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => navigate('/upload')}
                className="btn-comic btn-comic-yellow text-[10px] py-1 px-2.5 font-black"
              >
                + Nhập Link YouTube
              </button>
              {user?.id && (
                <button
                  type="button"
                  onClick={() => navigate(`/library?userId=${user.id}`)}
                  className="badge-comic badge-comic-blue text-[9px] py-0.5 px-2 font-bold hover:opacity-90 cursor-pointer"
                >
                  Xem trong Thư Viện →
                </button>
              )}
            </div>
          </div>

          {myAudios.length > 0 && (
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={uploadSearch}
                onChange={(e) => {
                  setUploadSearch(e.target.value);
                  setMyAudiosPage(1);
                }}
                placeholder="Lọc nhanh truyện đã nhập..."
                className="input-comic text-xs py-1.5 flex-1"
              />
              {uploadSearch && (
                <button
                  type="button"
                  onClick={() => {
                    setUploadSearch('');
                    setMyAudiosPage(1);
                  }}
                  className="btn-comic text-[11px] py-1.5 px-2.5 shrink-0"
                >
                  Xóa lọc
                </button>
              )}
            </div>
          )}

          {filteredMyAudios.length === 0 ? (
            <div className="py-8 flex flex-col items-center gap-2 text-center">
              <span className="text-xs font-semibold text-[var(--ink-muted)]">
                {myAudios.length === 0
                  ? 'Bạn chưa nhập video YouTube nào'
                  : 'Không tìm thấy truyện phù hợp'}
              </span>
              <button
                type="button"
                onClick={() => (myAudios.length === 0 ? navigate('/upload') : setUploadSearch(''))}
                className="btn-comic btn-comic-yellow text-[11px] py-1.5 px-3"
              >
                {myAudios.length === 0 ? '+ Nhập Link YouTube' : 'Hiển thị tất cả'}
              </button>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {paginatedMyAudios.map((audio, idx) => {
                  const swipeKey = `up-${audio.id}`;
                  const uploadActions = resolveCardSwipeActions({
                    context: 'my',
                    audio,
                    user,
                  });
                  const statusUpper = String(audio.status || 'ACTIVE').toUpperCase();
                  return (
                    <SwipeableAudioCard
                      key={audio.id}
                      audioId={swipeKey}
                      actions={uploadActions}
                      isOpen={openSwipeId === swipeKey}
                      onOpenChange={(open) => setOpenSwipeId(open ? swipeKey : null)}
                      showPeekHint={idx === 0}
                      onAction={async (action) => {
                        if (action.key === 'edit') {
                          setEditingAudio(audio);
                        } else if (action.key === 'toggle_visibility') {
                          const nextStatus: 'ACTIVE' | 'PRIVATE' = statusUpper === 'PRIVATE' ? 'ACTIVE' : 'PRIVATE';
                          try {
                            await toggleVisibilityMutation.mutateAsync({ id: audio.id, nextStatus });
                            toast.success(
                              nextStatus === 'PRIVATE'
                                ? 'Đã ẩn khỏi thư viện chung (chỉ mình bạn thấy)'
                                : 'Đã công khai lại lên thư viện chung'
                            );
                          } catch (err: any) {
                            toast.error(err?.response?.data?.error || 'Không thể đổi trạng thái hiển thị');
                          }
                        } else if (action.key === 'delete_audio') {
                          setDeletingAudio(audio);
                        }
                      }}
                    >
                  <article
                    className={`card-comic-sm card-stretched p-2.5 bg-[var(--surface-elevated)] flex items-center justify-between gap-2.5 hover:bg-[var(--surface-muted)] transition-colors group ${
                      statusUpper === 'PRIVATE' ? 'opacity-90 border-dashed' : ''
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img
                        src={audio.thumbnailUrl || '/wavelink-icon.png'}
                        alt={audio.title}
                        loading="lazy"
                        decoding="async"
                        className="w-11 h-14 rounded-lg border-2 border-[var(--border-ink)] object-cover shrink-0 bg-[#111113]"
                      />
                      <div className="flex flex-col min-w-0">
                        <div className="flex items-center gap-1 min-w-0">
                          <Link
                            to={buildPlayerPath(audio)}
                            className="card-link font-extrabold text-xs text-[var(--ink-primary)] truncate leading-tight group-hover:text-[#3A86FF] transition-colors"
                          >
                            {audio.title}
                          </Link>
                          {statusUpper === 'PRIVATE' && (
                            <span className="badge-comic badge-comic-white text-[8px] py-0 px-1 font-black shrink-0 inline-flex items-center gap-0.5">
                              <EyeOff className="w-2.5 h-2.5" /> RIÊNG TƯ
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] font-semibold text-[var(--ink-muted)] mt-0.5 font-mono">
                          {audio.totalEpisodes || audio.episodes?.length || 1} Tập ·{' '}
                          {audio.formattedDuration || '24h 00m'}
                        </span>
                      </div>
                    </div>
                    <span
                      aria-hidden="true"
                      className="btn-comic text-[10px] py-1.5 px-3 shrink-0"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      <span>Xem</span>
                    </span>
                  </article>
                    </SwipeableAudioCard>
                  );
                })}
              </div>

              <Pagination
                currentPage={safeMyAudiosPage}
                totalPages={totalMyAudiosPages}
                totalItems={filteredMyAudios.length}
                pageSize={pageSize}
                onPageChange={(p) => setMyAudiosPage(p)}
              />
            </>
          )}
        </div>
      )}

      {activeContentTab === 'orders' && (
        <div className="card-comic p-4 flex flex-col gap-3" data-testid="profile-vip-orders-section">
          <div className="flex items-center justify-between pb-2.5 border-b-2 border-[var(--border-ink)]/15 gap-2 flex-wrap">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg border-2 border-[#111113] bg-[#8338EC]/15 text-[#8338EC] flex items-center justify-center shrink-0">
                <ReceiptText className="w-4 h-4" strokeWidth={2.5} />
              </div>
              <span className="font-extrabold text-xs sm:text-sm uppercase text-[var(--ink-primary)]">
                Đơn Hàng &amp; Lịch Sử VIP
              </span>
              <span className="badge-comic badge-comic-teal text-[9px] font-black">
                {paidOrders.length} ĐÃ THANH TOÁN
              </span>
            </div>
            <button
              type="button"
              onClick={() => navigate('/membership')}
              className="text-[11px] font-extrabold text-[#3A86FF] hover:underline cursor-pointer"
            >
              Xem các gói VIP →
            </button>
          </div>

          <div
            data-testid="profile-order-filter-tabs"
            className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5"
          >
            {(
              [
                { id: 'all', label: `Tất cả (${allOrders.length})` },
                { id: 'pending', label: `Chờ thanh toán (${activePendingOrder ? 1 : 0})` },
                { id: 'paid', label: `Đã thanh toán (${paidOrders.length})` },
                ...(otherOrdersCount > 0
                  ? [{ id: 'other', label: `Đã hủy / Khác (${otherOrdersCount})` } as const]
                  : []),
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                data-testid={`profile-order-filter-${f.id}`}
                onClick={() => {
                  setOrderStatusFilter(f.id);
                  setOrdersPage(1);
                }}
                className={`btn-comic text-[11px] py-1 px-2.5 whitespace-nowrap shrink-0 ${
                  orderStatusFilter === f.id
                    ? 'btn-comic-primary font-black'
                    : 'bg-[var(--surface-elevated)]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {/* Active Unexpired Pending Order Card */}
          {activePendingOrder && (orderStatusFilter === 'all' || orderStatusFilter === 'pending') && (
            <div
              data-testid="profile-pending-vip-order"
              className="card-comic-sm p-3.5 bg-[#FFF8CC] text-[#111113] border-2 border-[#111113] flex flex-col gap-2.5"
            >
              <div className="flex items-start justify-between gap-2 flex-wrap">
                <div className="flex flex-col min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="badge-comic badge-comic-yellow text-[9px] font-black">
                      ĐANG CHỜ THANH TOÁN
                    </span>
                    <span className="badge-comic badge-comic-red text-[9px] font-mono font-black inline-flex items-center gap-1">
                      <Timer className="w-3 h-3" strokeWidth={2.5} />
                      <span>{formatCountdown(pendingRemainingSec)}</span>
                    </span>
                  </div>
                  <span className="font-extrabold text-sm mt-1">
                    {activePendingOrder.packageName || activePendingOrder.packageId}
                    {activePendingOrder.durationDays ? ` (+${activePendingOrder.durationDays} ngày)` : ''}
                  </span>
                  <span className="text-[11px] font-mono font-semibold text-[#111113]/75">
                    Mã đơn: {activePendingOrder.orderCode}
                  </span>
                </div>

                <div className="text-right shrink-0">
                  <span className="font-comic font-extrabold text-lg text-[#E63946]">
                    {formatVND(activePendingOrder.priceVND || activePendingOrder.amount || 0)}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap pt-1 border-t border-[#111113]/20">
                <button
                  type="button"
                  onClick={() =>
                    navigate(`/membership?orderCode=${encodeURIComponent(activePendingOrder.orderCode)}`)
                  }
                  className="btn-comic btn-comic-yellow text-xs py-1.5 px-3 font-black"
                >
                  <QrCode className="w-3.5 h-3.5" strokeWidth={2.5} />
                  <span>Tiếp Tục Thanh Toán QR</span>
                </button>
                <button
                  type="button"
                  onClick={handleCheckPendingOrder}
                  disabled={isCheckingOrder}
                  className="btn-comic btn-comic-teal text-xs py-1.5 px-3 font-bold"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${isCheckingOrder ? 'animate-spin' : ''}`}
                    strokeWidth={2.5}
                  />
                  <span>{isCheckingOrder ? 'Đang kiểm tra...' : 'Kiểm Tra'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedOrderDetail(activePendingOrder)}
                  className="btn-comic text-xs py-1.5 px-3 font-bold bg-white text-[#111113]"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Xem chi tiết</span>
                </button>
                <button
                  type="button"
                  onClick={handleCancelPendingOrder}
                  disabled={cancelOrderMutation.isPending}
                  className="btn-comic btn-comic-red text-xs py-1.5 px-3 font-bold ml-auto"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={2.5} />
                  <span>Hủy Đơn</span>
                </button>
              </div>
            </div>
          )}

          {/* Filtered VIP Order History */}
          {filteredOrderHistory.length === 0 ? (
            !(activePendingOrder && (orderStatusFilter === 'all' || orderStatusFilter === 'pending')) && (
              <div className="card-comic-sm p-3 bg-[var(--surface-elevated)] flex items-center justify-between gap-3 flex-wrap">
                <span className="text-xs font-semibold text-[var(--ink-muted)]">
                  {orderStatusFilter === 'pending'
                    ? 'Hiện không có đơn nào đang chờ thanh toán.'
                    : isVipOrAdmin
                      ? `Tài khoản ${user?.role} đang được mở toàn bộ đặc quyền VIP.`
                      : 'Bạn chưa có giao dịch nâng cấp VIP nào phù hợp.'}
                </span>
                {!isVipOrAdmin && (
                  <button
                    type="button"
                    onClick={() => navigate('/membership')}
                    className="btn-comic btn-comic-yellow text-xs py-1.5 px-3.5 font-black shrink-0"
                  >
                    <Crown className="w-3.5 h-3.5" />
                    <span>Đăng Ký VIP Ngay</span>
                  </button>
                )}
              </div>
            )
          ) : (
            <div className="flex flex-col gap-2" data-testid="profile-paid-vip-history">
              {paginatedOrders.map((order) => {
                const statusMeta = getOrderHistoryStatusMeta(order.status);
                return (
                  <div
                    key={order.orderCode}
                    className="card-comic-sm p-3 bg-[var(--surface-elevated)] flex items-center justify-between gap-3 flex-wrap"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-xl border-2 border-[#111113] bg-[#2A9D8F] text-white flex items-center justify-center shrink-0 shadow-comic-sm">
                        <CheckCircle2 className="w-4 h-4" strokeWidth={2.5} />
                      </div>
                      <div className="flex flex-col min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-extrabold text-xs text-[var(--ink-primary)] truncate">
                            {order.packageName || order.packageId}
                          </span>
                          <span className={`badge-comic ${statusMeta.badgeClass} text-[8px] py-0 px-1.5 font-black`}>
                            {statusMeta.label}
                          </span>
                        </div>
                        <span className="text-[11px] font-semibold text-[var(--ink-secondary)] mt-0.5">
                          +{order.durationDays || 30} ngày ·{' '}
                          <strong className="text-[#E63946]">
                            {formatVND(order.priceVND || order.amount || 0)}
                          </strong>
                        </span>
                        <span className="text-[10px] font-mono text-[var(--ink-muted)]">
                          Mã: {order.orderCode} · {formatPaidDate(order.paidAt || order.createdAt)}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setSelectedOrderDetail(order)}
                      data-testid={`view-order-detail-${order.orderCode}`}
                      className="btn-comic btn-comic-primary text-[11px] py-1.5 px-3 font-bold shrink-0"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Xem chi tiết</span>
                    </button>
                  </div>
                );
              })}

              <Pagination
                currentPage={safeOrdersPage}
                totalPages={totalOrdersPages}
                totalItems={filteredOrderHistory.length}
                pageSize={pageSize}
                onPageChange={(p) => setOrdersPage(p)}
              />
            </div>
          )}
        </div>
      )}

      {/* Edit Name Modal */}
      <Modal
        isOpen={isEditNameOpen}
        onClose={() => setIsEditNameOpen(false)}
        title="ĐỔI TÊN ĐỘC GIẢ"
        confirmText="Lưu Tên"
        onConfirm={handleUpdateName}
        size="sm"
      >
        <div className="flex flex-col gap-1.5">
          <label className="font-extrabold text-[11px] uppercase text-[var(--ink-primary)]">
            Tên người dùng mới
          </label>
          <input
            type="text"
            value={newUsername}
            onChange={(e) => setNewUsername(e.target.value)}
            className="input-comic text-xs py-2"
          />
        </div>
      </Modal>

      {/* Change Password Modal */}
      <Modal
        isOpen={isChangePasswordOpen}
        onClose={() => setIsChangePasswordOpen(false)}
        title="ĐỔI MẬT KHẨU"
        confirmText="Đổi Mật Khẩu"
        onConfirm={handleChangePassword}
        size="sm"
      >
        <div className="flex flex-col gap-2">
          <label className="font-extrabold text-[11px] uppercase text-[var(--ink-primary)]">
            Mật khẩu hiện tại
          </label>
          <input
            type="password"
            value={oldPassword}
            onChange={(e) => setOldPassword(e.target.value)}
            className="input-comic text-xs py-2"
            placeholder="••••••••"
          />
          <label className="font-extrabold text-[11px] uppercase text-[var(--ink-primary)] mt-1">
            Mật khẩu mới
          </label>
          <input
            type="password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="input-comic text-xs py-2"
            placeholder="••••••••"
          />
        </div>
      </Modal>

      {/* Logout Modal */}
      <Modal
        isOpen={isLogoutModalOpen}
        onClose={() => setIsLogoutModalOpen(false)}
        title="ĐĂNG XUẤT?"
        confirmText="Đăng Xuất"
        isDanger
        onConfirm={handleLogout}
        size="sm"
      >
        <p className="text-xs font-semibold text-[var(--ink-secondary)] leading-snug">
          Bạn có chắc chắn muốn đăng xuất khỏi ứng dụng?
        </p>
      </Modal>

      {/* Cover Wallpaper Modal */}
      <CoverImageModal
        isOpen={isCoverOpen}
        onClose={() => setIsCoverOpen(false)}
        coverInput={coverInput}
        onChangeCoverInput={setCoverInput}
        currentCoverUrl={user?.coverUrl}
        onSave={handleUpdateCover}
      />

      {/* Order Receipt Detail Modal */}
      <OrderDetailModal
        order={selectedOrderDetail}
        onClose={() => setSelectedOrderDetail(null)}
        onResumeQR={(order) =>
          navigate(`/membership?orderCode=${encodeURIComponent(order.orderCode)}`)
        }
        onNavigateSupport={() => navigate('/settings')}
      />

      {/* Current Plan RBAC Detail Modal */}
      <PlanDetailModal
        isOpen={isPlanDetailOpen}
        onClose={() => setIsPlanDetailOpen(false)}
        user={user}
        membership={myMembership}
      />

      <QuickEditAudioModal audio={editingAudio} onClose={() => setEditingAudio(null)} />

      <Modal
        isOpen={Boolean(deletingAudio)}
        onClose={() => setDeletingAudio(null)}
        title="Xác nhận xóa audio"
        confirmText={deleteAudioMutation.isPending ? 'Đang xóa...' : 'Xóa vĩnh viễn'}
        cancelText="Hủy"
        isDanger
        onConfirm={async () => {
          if (!deletingAudio) return false;
          try {
            await deleteAudioMutation.mutateAsync(deletingAudio.id);
            toast.success('Đã xóa audio khỏi hệ thống');
            return true;
          } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Không thể xóa audio');
            return false;
          }
        }}
        size="sm"
      >
        <p className="text-xs sm:text-sm font-semibold text-[var(--ink-secondary)] leading-relaxed">
          Bạn có chắc chắn muốn xóa vĩnh viễn{' '}
          <strong className="text-[var(--ink-primary)]">{deletingAudio?.title}</strong> khỏi hệ thống?
        </p>
      </Modal>
      <Modal
        isOpen={isConfirmDeleteHistoryOpen}
        onClose={() => setIsConfirmDeleteHistoryOpen(false)}
        title="Xác nhận xóa lịch sử nghe"
        confirmText={
          removeBatchHistoryMutation.isPending
            ? 'Đang xóa...'
            : `Xóa ${selectedHistoryIds.size} mục`
        }
        cancelText="Hủy"
        isDanger
        onConfirm={async () => {
          const ids = Array.from(selectedHistoryIds);
          if (ids.length === 0) return false;
          try {
            await removeBatchHistoryMutation.mutateAsync(ids);
            toast.success(`Đã xóa ${ids.length} audio khỏi lịch sử nghe`);
            exitHistorySelectMode();
            return true;
          } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Không thể xóa lịch sử nghe');
            return false;
          }
        }}
        size="sm"
      >
        <p className="text-xs sm:text-sm font-semibold text-[var(--ink-secondary)] leading-relaxed">
          Bạn có chắc chắn muốn xóa{' '}
          <strong className="text-[var(--ink-primary)]">{selectedHistoryIds.size} audio</strong> đã
          chọn khỏi lịch sử và tiến độ nghe của bạn? Hành động này không xóa audio gốc trong thư
          viện.
        </p>
      </Modal>
    </div>
  );
};

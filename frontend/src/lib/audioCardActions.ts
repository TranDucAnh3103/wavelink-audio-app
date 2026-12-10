import type { AudioItem, User } from '@/types';

export type CardSwipeContext =
  | 'all'
  | 'my'
  | 'listening'
  | 'history'
  | 'favorite'
  | 'completed';

export type CardQuickActionKey =
  | 'edit'
  | 'toggle_visibility'
  | 'mark_completed'
  | 'unmark_completed'
  | 'delete_audio'
  | 'remove_history'
  | 'remove_favorite';

export type CardActionTone = 'yellow' | 'blue' | 'teal' | 'purple' | 'neutral' | 'red';

export interface CardQuickAction {
  key: CardQuickActionKey;
  label: string;
  title: string;
  tone: CardActionTone;
  disabled?: boolean;
}

export function isAudioOwner(audio: Pick<AudioItem, 'createdBy'>, user?: User | null): boolean {
  if (!user || user.isGuest || !user.id) return false;
  if (!audio.createdBy) return false;
  return Number(audio.createdBy) === Number(user.id);
}

export function resolveCardSwipeActions(params: {
  context: CardSwipeContext | string;
  audio: Pick<AudioItem, 'createdBy' | 'status' | 'progressPercent' | 'completedAll'>;
  user?: User | null;
}): CardQuickAction[] {
  const { context, audio, user } = params;
  const owner = isAudioOwner(audio, user);
  const statusUpper = String(audio.status || 'ACTIVE').toUpperCase();
  const isPrivate = statusUpper === 'PRIVATE';
  const isAdminHidden = statusUpper === 'HIDDEN';
  const isCompleted = Boolean(audio.completedAll || (audio.progressPercent ?? 0) >= 100);

  const editAction: CardQuickAction = {
    key: 'edit',
    label: 'Sửa',
    title: 'Chỉnh sửa thông tin audio',
    tone: 'yellow',
  };

  const visibilityAction: CardQuickAction = {
    key: 'toggle_visibility',
    label: isAdminHidden ? 'Đã khóa' : isPrivate ? 'Hiện' : 'Ẩn',
    title: isAdminHidden
      ? 'Audio này đã bị quản trị viên ẩn'
      : isPrivate
        ? 'Công khai lại lên thư viện chung'
        : 'Ẩn khỏi thư viện chung (chỉ mình bạn thấy)',
    tone: isPrivate ? 'teal' : 'purple',
    disabled: isAdminHidden,
  };

  const deleteAudioAction: CardQuickAction = {
    key: 'delete_audio',
    label: 'Xóa',
    title: 'Xóa vĩnh viễn audio này',
    tone: 'red',
  };

  const markCompletedAction: CardQuickAction = {
    key: 'mark_completed',
    label: 'Đã xong',
    title: 'Đánh dấu đã xem toàn bộ truyện',
    tone: 'teal',
  };

  const unmarkCompletedAction: CardQuickAction = {
    key: 'unmark_completed',
    label: 'Bỏ xong',
    title: 'Bỏ trạng thái đã xem toàn bộ truyện',
    tone: 'blue',
  };

  const removeHistoryAction: CardQuickAction = {
    key: 'remove_history',
    label: 'Gỡ',
    title: 'Xóa khỏi lịch sử & tiến độ nghe của bạn',
    tone: 'red',
  };

  const removeFavoriteAction: CardQuickAction = {
    key: 'remove_favorite',
    label: 'Bỏ thích',
    title: 'Xóa khỏi danh sách yêu thích',
    tone: 'red',
  };

  switch (context) {
    case 'my':
      if (!owner && user?.role !== 'ADMIN') return [];
      return [editAction, visibilityAction, deleteAudioAction];

    case 'all':
      if (!owner) return [];
      return [editAction, visibilityAction, deleteAudioAction];

    case 'listening':
    case 'history':
      return [...(owner ? [editAction] : []), markCompletedAction, removeHistoryAction];

    case 'favorite':
      return [
        ...(owner ? [editAction] : []),
        isCompleted ? unmarkCompletedAction : markCompletedAction,
        removeFavoriteAction,
      ];

    case 'completed':
      return [...(owner ? [editAction] : []), unmarkCompletedAction, removeHistoryAction];

    default:
      return [];
  }
}

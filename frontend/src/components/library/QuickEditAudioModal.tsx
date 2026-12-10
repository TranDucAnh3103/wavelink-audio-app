import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Lock } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { useCategories } from '@/hooks/useCategories';
import { useUpdateAudio } from '@/hooks/useAudio';
import { toast } from '@/components/ui/Toast';
import type { AudioItem } from '@/types';

export interface QuickEditAudioModalProps {
  audio: AudioItem | null;
  onClose: () => void;
}

export const QuickEditAudioModal: React.FC<QuickEditAudioModalProps> = ({ audio, onClose }) => {
  const { data: categories = [] } = useCategories();
  const updateAudio = useUpdateAudio();

  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [categoryId, setCategoryId] = useState<number>(0);
  const [tagsText, setTagsText] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);

  const isAdminHidden = String(audio?.status || '').toUpperCase() === 'HIDDEN';

  useEffect(() => {
    if (!audio) return;
    setTitle(audio.title || '');
    setAuthor(audio.author || '');
    setCategoryId(audio.categoryId || categories[0]?.id || 0);
    setTagsText((audio.tags || []).join(', '));
    setIsPrivate(String(audio.status || '').toUpperCase() === 'PRIVATE');
  }, [audio, categories]);

  const handleSave = async () => {
    if (!audio) return false;
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      toast.error('Tiêu đề truyện không được để trống');
      return false;
    }

    const tags = tagsText
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    try {
      await updateAudio.mutateAsync({
        id: audio.id,
        data: {
          title: cleanTitle,
          author: author.trim(),
          categoryId: categoryId > 0 ? categoryId : audio.categoryId,
          tags,
          ...(isAdminHidden ? {} : { status: isPrivate ? 'PRIVATE' : 'ACTIVE' }),
        },
      });
      toast.success('Đã cập nhật thông tin audio');
      return true;
    } catch (err: any) {
      toast.error(err?.response?.data?.error || err?.message || 'Không thể cập nhật audio');
      return false;
    }
  };

  return (
    <Modal
      isOpen={Boolean(audio)}
      onClose={onClose}
      title="Chỉnh sửa audio của bạn"
      confirmText={updateAudio.isPending ? 'Đang lưu...' : 'Lưu thay đổi'}
      cancelText="Đóng"
      onConfirm={handleSave}
      size="md"
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <label className="text-xs font-extrabold text-[var(--ink-secondary)] uppercase">
            Tiêu đề truyện
          </label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={250}
            className="input-comic text-sm font-bold"
            placeholder="Nhập tiêu đề..."
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="flex flex-col gap-1">
            <label className="text-xs font-extrabold text-[var(--ink-secondary)] uppercase">
              Tác giả / Kênh
            </label>
            <input
              type="text"
              value={author}
              onChange={(e) => setAuthor(e.target.value)}
              maxLength={140}
              className="input-comic text-sm"
              placeholder="Tên tác giả..."
            />
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-xs font-extrabold text-[var(--ink-secondary)] uppercase">
              Thể loại
            </label>
            <select
              value={categoryId}
              onChange={(e) => setCategoryId(Number(e.target.value))}
              className="input-comic text-sm font-bold cursor-pointer"
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-col gap-1">
          <label className="text-xs font-extrabold text-[var(--ink-secondary)] uppercase">
            Thẻ (phân cách bằng dấu phẩy)
          </label>
          <input
            type="text"
            value={tagsText}
            onChange={(e) => setTagsText(e.target.value)}
            className="input-comic text-xs"
            placeholder="VD: Tiên Hiệp, Hệ Thống, Full"
          />
        </div>

        {isAdminHidden ? (
          <div className="card-comic-sm p-2.5 bg-[#FFF1F2] dark:bg-[#2F161A] flex items-center gap-2 text-xs font-bold text-[#E63946]">
            <Lock className="w-4 h-4 shrink-0" />
            <span>Audio này đang bị quản trị viên ẩn khỏi hệ thống.</span>
          </div>
        ) : (
          <label className="card-comic-sm p-3 bg-[var(--surface-elevated)] flex items-center justify-between gap-3 cursor-pointer">
            <div className="flex items-center gap-2.5 min-w-0">
              {isPrivate ? (
                <EyeOff className="w-4 h-4 text-[#8338EC] shrink-0" strokeWidth={2.5} />
              ) : (
                <Eye className="w-4 h-4 text-[#2A9D8F] shrink-0" strokeWidth={2.5} />
              )}
              <div className="flex flex-col min-w-0">
                <span className="text-xs font-extrabold text-[var(--ink-primary)]">
                  Ẩn khỏi thư viện chung (Riêng tư)
                </span>
                <span className="text-[11px] font-semibold text-[var(--ink-muted)]">
                  {isPrivate
                    ? 'Chỉ mình bạn thấy và nghe trong mục Của tôi'
                    : 'Đang hiển thị công khai trên thư viện chung'}
                </span>
              </div>
            </div>
            <input
              type="checkbox"
              checked={isPrivate}
              onChange={(e) => setIsPrivate(e.target.checked)}
              className="w-5 h-5 accent-[#8338EC] shrink-0 cursor-pointer"
            />
          </label>
        )}
      </div>
    </Modal>
  );
};

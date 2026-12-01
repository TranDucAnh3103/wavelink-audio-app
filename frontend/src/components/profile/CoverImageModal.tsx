import React from 'react';
import { Link2, Trash2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { toast } from '@/components/ui/Toast';
import {
  WALLPAPER_PRESETS,
  validateCoverImageInput,
} from '@/lib/coverImage';

export interface CoverImageModalProps {
  isOpen: boolean;
  onClose: () => void;
  coverInput: string;
  onChangeCoverInput: (value: string) => void;
  currentCoverUrl?: string;
  onSave: (urlToSave?: string) => Promise<boolean>;
}

export const CoverImageModal: React.FC<CoverImageModalProps> = ({
  isOpen,
  onClose,
  coverInput,
  onChangeCoverInput,
  currentCoverUrl,
  onSave,
}) => {
  const trimmed = coverInput.trim();
  const validation = trimmed ? validateCoverImageInput(trimmed, 'Hình nền') : { ok: true, value: '' };

  const handleConfirm = async () => {
    const check = validateCoverImageInput(coverInput, 'Hình nền');
    if (!check.ok) {
      toast.error(check.error);
      return false;
    }
    return onSave(check.value);
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="HÌNH NỀN TÀI KHOẢN"
      confirmText="Áp Dụng"
      cancelText="Hủy"
      onConfirm={handleConfirm}
      size="md"
    >
      <div className="flex flex-col gap-3 py-1">
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="cover-url-input"
            className="text-xs font-bold text-[var(--ink-primary)] flex items-center gap-1.5"
          >
            <Link2 className="w-3.5 h-3.5 text-[#3A86FF]" strokeWidth={2.5} />
            <span>Dán đường dẫn ảnh (URL):</span>
          </label>

          <input
            id="cover-url-input"
            type="url"
            aria-label="Đường dẫn ảnh hình nền"
            value={coverInput}
            onChange={(e) => onChangeCoverInput(e.target.value)}
            placeholder="https://example.com/wallpaper.jpg"
            className="input-comic text-xs font-mono font-bold"
          />

          <div className="flex items-center justify-between gap-2 text-[10px] font-semibold">
            <span className={validation.ok ? 'text-[var(--ink-muted)]' : 'text-[#E63946] font-bold'}>
              {!validation.ok
                ? validation.error
                : 'Chỉ hỗ trợ dán link ảnh URL (http:// hoặc https://) hoặc chọn từ 10 mẫu có sẵn.'}
            </span>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-[11px] font-bold text-[var(--ink-secondary)]">
            Hoặc chọn từ thư viện ({WALLPAPER_PRESETS.length} hình nền):
          </span>
          <div className="grid grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-1">
            {WALLPAPER_PRESETS.map((preset) => (
              <button
                type="button"
                key={preset.name}
                data-testid={`wallpaper-preset-${preset.name.toLowerCase().replace(/\s+/g, '-')}`}
                onClick={() => onChangeCoverInput(preset.url)}
                className={`card-comic-sm p-1.5 flex flex-col gap-1 text-left cursor-pointer ${
                  coverInput === preset.url
                    ? 'bg-[var(--surface-accent-soft)] !border-[#FFE600]'
                    : 'bg-[var(--surface-elevated)]'
                }`}
              >
                <img
                  src={preset.url}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  className="w-full h-14 object-cover rounded"
                />
                <span className="text-[10px] font-black text-[var(--ink-primary)] truncate">
                  {preset.name}
                </span>
              </button>
            ))}
          </div>
        </div>

        {trimmed && validation.ok && (
          <div className="flex flex-col gap-1">
            <span className="text-[11px] font-bold text-[var(--ink-secondary)]">Xem trước:</span>
            <div
              className="w-full h-20 rounded-xl border-2 border-[var(--border-ink)] bg-cover bg-center shadow-comic-sm"
              style={{ backgroundImage: `url(${trimmed})` }}
            />
          </div>
        )}

        {currentCoverUrl && (
          <button
            type="button"
            onClick={() => onSave('')}
            className="btn-comic text-[11px] py-1.5 bg-[#FFF1F2] dark:bg-[#2F161A] text-[#E63946]"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Xóa hình nền hiện tại</span>
          </button>
        )}
      </div>
    </Modal>
  );
};

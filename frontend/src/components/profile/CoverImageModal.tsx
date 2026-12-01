import React, { useRef, useState } from 'react';
import { Trash2, UploadCloud } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { toast } from '@/components/ui/Toast';
import {
  MAX_COVER_BASE64_BYTES,
  WALLPAPER_PRESETS,
  compressImageFileToBase64,
  getDataUrlDecodedBytes,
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
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isCompressing, setIsCompressing] = useState(false);

  const trimmed = coverInput.trim();
  const isDataUri = trimmed.toLowerCase().startsWith('data:');
  const dataUriBytes = isDataUri ? getDataUrlDecodedBytes(trimmed) : 0;
  const validation = trimmed ? validateCoverImageInput(trimmed, 'Hình nền') : { ok: true, value: '' };

  const handleFileOrClipboardImage = async (file: File) => {
    if (!file.type.startsWith('image/')) {
      toast.error('Vui lòng chọn tệp hình ảnh (PNG, JPG, WEBP, GIF).');
      return;
    }
    setIsCompressing(true);
    try {
      const compressed = await compressImageFileToBase64(file, MAX_COVER_BASE64_BYTES);
      onChangeCoverInput(compressed);
      toast.success('Đã nạp & tối ưu ảnh hình nền (≤ 64KB).');
    } catch (err: unknown) {
      toast.error((err as Error).message || 'Không thể xử lý ảnh này.');
    } finally {
      setIsCompressing(false);
    }
  };

  const handlePaste = async (e: React.ClipboardEvent<HTMLInputElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const file = items[i].getAsFile();
        if (file) {
          e.preventDefault();
          await handleFileOrClipboardImage(file);
          return;
        }
      }
    }
  };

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
      confirmText={isCompressing ? 'Đang xử lý ảnh...' : 'Áp Dụng'}
      cancelText="Hủy"
      onConfirm={handleConfirm}
      size="md"
    >
      <div className="flex flex-col gap-3 py-1">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <label className="text-xs font-bold text-[var(--ink-primary)]">
              Link ảnh (URL) hoặc Base64 (tối đa 64KB):
            </label>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={isCompressing}
              className="btn-comic btn-comic-teal text-[10px] py-1 px-2.5 font-black shrink-0"
            >
              <UploadCloud className="w-3.5 h-3.5" />
              <span>{isCompressing ? 'Đang nén...' : 'Chọn ảnh từ máy'}</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  void handleFileOrClipboardImage(file);
                }
                e.target.value = '';
              }}
            />
          </div>

          <input
            type="text"
            aria-label="Đường dẫn ảnh hình nền"
            value={coverInput}
            onChange={(e) => onChangeCoverInput(e.target.value)}
            onPaste={handlePaste}
            placeholder="https://example.com/wallpaper.jpg hoặc dán ảnh / data:image/...base64,..."
            className="input-comic text-xs font-mono font-bold"
          />

          <div className="flex items-center justify-between gap-2 text-[10px] font-semibold">
            <span className={validation.ok ? 'text-[var(--ink-muted)]' : 'text-[#E63946] font-bold'}>
              {!validation.ok
                ? validation.error
                : isDataUri
                  ? `Base64 hợp lệ (${Math.max(1, Math.round(dataUriBytes / 1024))}KB / 64KB)`
                  : 'Hỗ trợ link http/https, dán ảnh trực tiếp hoặc chọn ảnh từ máy (tự nén ≤ 64KB).'}
            </span>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-[11px] font-bold text-[var(--ink-secondary)]">
            Hoặc chọn mẫu Manga/Anime có sẵn:
          </span>
          <div className="grid grid-cols-2 gap-2">
            {WALLPAPER_PRESETS.map((preset) => (
              <button
                type="button"
                key={preset.name}
                onClick={() => onChangeCoverInput(preset.url)}
                className={`card-comic-sm p-1.5 flex flex-col gap-1 text-left cursor-pointer ${
                  coverInput === preset.url
                    ? 'bg-[var(--surface-accent-soft)] !border-[#FFE600]'
                    : 'bg-[var(--surface-elevated)]'
                }`}
              >
                <img
                  src={preset.url}
                  alt={preset.name}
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

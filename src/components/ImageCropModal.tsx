import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Crop, RotateCcw, X } from 'lucide-react';

export interface CropRect {
  /** Normalized [0..1] coordinates relative to the full image */
  x: number;
  y: number;
  w: number;
  h: number;
}

const FULL_CROP: CropRect = { x: 0, y: 0, w: 1, h: 1 };

interface ImageCropModalProps {
  imageUrl: string;
  fileName: string;
  initialCrop?: CropRect;
  onClose: () => void;
  onConfirm: (imageData: ImageData, dataUrl: string, crop: CropRect) => void;
}

type DragMode = 'move' | 'nw' | 'ne' | 'sw' | 'se';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function ImageCropModal({
  imageUrl,
  fileName,
  initialCrop = FULL_CROP,
  onClose,
  onConfirm,
}: ImageCropModalProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const confirmedRef = useRef(false);

  const [crop, setCrop] = useState<CropRect>(initialCrop);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const [loadError, setLoadError] = useState(false);

  const dragRef = useRef<{
    mode: DragMode;
    startX: number;
    startY: number;
    startCrop: CropRect;
    frameW: number;
    frameH: number;
  } | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    confirmedRef.current = false;
    if (!dialog.open) {
      dialog.showModal();
    }
    return () => {
      confirmedRef.current = true;
      if (dialog.open) dialog.close();
    };
  }, []);

  const minFracW = naturalSize.w > 0 ? Math.min(0.95, Math.max(0.06, 24 / naturalSize.w)) : 0.08;
  const minFracH = naturalSize.h > 0 ? Math.min(0.95, Math.max(0.06, 24 / naturalSize.h)) : 0.08;

  const startDrag = (mode: DragMode, e: React.PointerEvent<HTMLElement>) => {
    const frame = frameRef.current;
    if (!frame) return;
    const rect = frame.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);

    dragRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      startCrop: crop,
      frameW: rect.width,
      frameH: rect.height,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const d = dragRef.current;
    if (!d) return;

    const dx = (e.clientX - d.startX) / d.frameW;
    const dy = (e.clientY - d.startY) / d.frameH;
    const s = d.startCrop;

    if (d.mode === 'move') {
      const nx = clamp(s.x + dx, 0, 1 - s.w);
      const ny = clamp(s.y + dy, 0, 1 - s.h);
      setCrop({ x: nx, y: ny, w: s.w, h: s.h });
      return;
    }

    let left = s.x;
    let top = s.y;
    let right = s.x + s.w;
    let bottom = s.y + s.h;

    if (d.mode === 'nw' || d.mode === 'sw') {
      left = clamp(s.x + dx, 0, right - minFracW);
    }
    if (d.mode === 'ne' || d.mode === 'se') {
      right = clamp(s.x + s.w + dx, left + minFracW, 1);
    }
    if (d.mode === 'nw' || d.mode === 'ne') {
      top = clamp(s.y + dy, 0, bottom - minFracH);
    }
    if (d.mode === 'sw' || d.mode === 'se') {
      bottom = clamp(s.y + s.h + dy, top + minFracH, 1);
    }

    setCrop({ x: left, y: top, w: right - left, h: bottom - top });
  };

  const endDrag = () => {
    dragRef.current = null;
  };

  const handleConfirm = useCallback(() => {
    const img = imgRef.current;
    if (!img || img.naturalWidth === 0 || img.naturalHeight === 0) return;

    const sx = Math.max(0, Math.round(crop.x * img.naturalWidth));
    const sy = Math.max(0, Math.round(crop.y * img.naturalHeight));
    const sw = Math.max(1, Math.min(img.naturalWidth - sx, Math.round(crop.w * img.naturalWidth)));
    const sh = Math.max(1, Math.min(img.naturalHeight - sy, Math.round(crop.h * img.naturalHeight)));

    // Crop at full resolution first, then cap longest edge to 1400px for smooth analysis
    const maxEdge = 1400;
    const scale = Math.min(1, maxEdge / Math.max(sw, sh));
    const outW = Math.max(1, Math.round(sw * scale));
    const outH = Math.max(1, Math.round(sh * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);
    const imageData = ctx.getImageData(0, 0, outW, outH);
    const dataUrl = canvas.toDataURL('image/png');
    confirmedRef.current = true;
    onConfirm(imageData, dataUrl, crop);
  }, [crop, onConfirm]);

  const selW = Math.max(1, Math.round(crop.w * naturalSize.w));
  const selH = Math.max(1, Math.round(crop.h * naturalSize.h));
  const isFull = crop.x <= 0.001 && crop.y <= 0.001 && crop.w >= 0.999 && crop.h >= 0.999;

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog modal-dialog-wide"
      aria-labelledby={titleId}
      onClose={() => {
        if (!confirmedRef.current) onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !loadError && naturalSize.w > 0) {
          const target = e.target as HTMLElement | null;
          if (target && target.tagName === 'BUTTON') return;
          e.preventDefault();
          handleConfirm();
        }
      }}
    >
      <div className="panel-header">
        <h1 id={titleId} className="panel-title" style={{ margin: 0 }}>
          <Crop size={15} />
          {t('crop.title', { fileName })}
        </h1>
        <button type="button" className="btn btn-sm btn-icon" onClick={onClose} aria-label={t('crop.closeAria')}>
          <X size={15} />
        </button>
      </div>

      <div className="crop-hint-bar">
        <span>{t('crop.hint')}</span>
      </div>

      <div className="crop-stage">
        {loadError ? (
          <div style={{ padding: 24, color: '#f8fafc', textAlign: 'center' }}>
            <p style={{ margin: '0 0 6px', fontWeight: 600 }}>{t('crop.loadErrorTitle')}</p>
            <p style={{ margin: 0, fontSize: 12.5, opacity: 0.85 }}>{t('crop.loadErrorDetail')}</p>
          </div>
        ) : (
          <div ref={frameRef} className="crop-frame">
            <img
              ref={imgRef}
              src={imageUrl}
              alt={t('crop.previewAlt')}
              className="crop-image"
              draggable={false}
              onLoad={(e) => {
                const el = e.currentTarget;
                setNaturalSize({ w: el.naturalWidth, h: el.naturalHeight });
                setLoadError(false);
              }}
              onError={() => setLoadError(true)}
            />

            {naturalSize.w > 0 && (
              <div
                className="crop-selection"
                style={{
                  left: `${crop.x * 100}%`,
                  top: `${crop.y * 100}%`,
                  width: `${crop.w * 100}%`,
                  height: `${crop.h * 100}%`,
                }}
                onPointerDown={(e) => startDrag('move', e)}
                onPointerMove={handlePointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
              >
                <div
                  className="crop-handle crop-handle-nw"
                  onPointerDown={(e) => startDrag('nw', e)}
                  onPointerMove={handlePointerMove}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                />
                <div
                  className="crop-handle crop-handle-ne"
                  onPointerDown={(e) => startDrag('ne', e)}
                  onPointerMove={handlePointerMove}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                />
                <div
                  className="crop-handle crop-handle-sw"
                  onPointerDown={(e) => startDrag('sw', e)}
                  onPointerMove={handlePointerMove}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                />
                <div
                  className="crop-handle crop-handle-se"
                  onPointerDown={(e) => startDrag('se', e)}
                  onPointerMove={handlePointerMove}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                />
              </div>
            )}
          </div>
        )}
      </div>

      <div className="modal-footer">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setCrop(FULL_CROP)}
            disabled={isFull || loadError}
          >
            <RotateCcw size={13} />
            {t('crop.resetFull')}
          </button>
          {naturalSize.w > 0 && (
            <span className="badge badge-neutral mono">
              {t('crop.selectedSize', { w: selW, h: selH })}
              {!isFull && t('crop.originalSize', { w: naturalSize.w, h: naturalSize.h })}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button type="button" className="btn" onClick={onClose}>
            {t('crop.cancel')}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleConfirm}
            disabled={loadError || naturalSize.w === 0}
            autoFocus
          >
            <Check size={14} />
            {t('crop.confirm')}
          </button>
        </div>
      </div>
    </dialog>
  );
}

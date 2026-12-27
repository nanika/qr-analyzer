import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Camera, RefreshCw, X } from 'lucide-react';
import { estimateSharpness, rgbaToGray } from '../core/image/preprocess';

interface CameraModalProps {
  onClose: () => void;
  onCapture: (imageData: ImageData, dataUrl: string, capturedAt: Date) => void;
}

type CameraError =
  | { kind: 'unavailableApi' }
  | { kind: 'startFailed'; message: string }
  | { kind: 'accessDenied' };

export function CameraModal({ onClose, onCapture }: CameraModalProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const closingRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [error, setError] = useState<CameraError | null>(null);
  const [sharpness, setSharpness] = useState<number>(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    closingRef.current = false;
    if (!dialog.open) {
      dialog.showModal();
    }
    return () => {
      closingRef.current = true;
      if (dialog.open) dialog.close();
    };
  }, []);

  useEffect(() => {
    let active = true;
    const stopStream = () => {
      streamRef.current?.getTracks().forEach((tTrack) => tTrack.stop());
      streamRef.current = null;
    };

    const start = async () => {
      stopStream();
      setError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setError({ kind: 'unavailableApi' });
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 960 } },
          audio: false,
        });
        if (!active) {
          stream.getTracks().forEach((tTrack) => tTrack.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
      } catch (err) {
        setError(
          err instanceof Error
            ? { kind: 'startFailed', message: err.message }
            : { kind: 'accessDenied' }
        );
      }
    };

    start();

    const timer = window.setInterval(() => {
      const v = videoRef.current;
      if (!v || v.readyState < 2 || v.videoWidth === 0) return;
      const c = document.createElement('canvas');
      const sw = 240;
      const sh = Math.max(120, Math.round((v.videoHeight / v.videoWidth) * sw));
      c.width = sw;
      c.height = sh;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(v, 0, 0, sw, sh);
      const img = ctx.getImageData(0, 0, sw, sh);
      const gray = rgbaToGray(img.data, sw, sh);
      setSharpness(Math.round(estimateSharpness(gray)));
    }, 380);

    return () => {
      active = false;
      window.clearInterval(timer);
      stopStream();
    };
  }, [facing]);

  const errorMessage = !error
    ? null
    : error.kind === 'unavailableApi'
      ? t('camera.unavailableApi')
      : error.kind === 'startFailed'
        ? t('camera.startFailed', { message: error.message })
        : t('camera.accessDenied');

  const handleRequestClose = () => {
    closingRef.current = true;
    onClose();
  };

  const handleCapture = () => {
    const v = videoRef.current;
    if (!v || v.videoWidth === 0) return;
    const canvas = document.createElement('canvas');
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(v, 0, 0);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/png');
    closingRef.current = true;
    onCapture(imageData, dataUrl, new Date());
    onClose();
  };

  const sharpLabel =
    sharpness > 450
      ? t('camera.sharpnessSharp')
      : sharpness > 160
        ? t('camera.sharpnessNormal')
        : t('camera.sharpnessBlurry');
  const sharpClass = sharpness > 450 ? 'badge-ok' : sharpness > 160 ? 'badge-neutral' : 'badge-warn';

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog modal-dialog-compact"
      aria-labelledby={titleId}
      onClose={() => {
        if (!closingRef.current) onClose();
      }}
    >
      <div className="panel-header">
        <h2 id={titleId} className="panel-title" style={{ margin: 0 }}>
          <Camera size={15} />
          {t('camera.title')}
        </h2>
        <button
          type="button"
          className="btn btn-sm btn-icon"
          onClick={handleRequestClose}
          aria-label={t('camera.closeAria')}
        >
          <X size={15} />
        </button>
      </div>

      <div className="camera-viewport">
        {errorMessage ? (
          <div style={{ padding: 24, color: '#f8fafc', textAlign: 'center', marginTop: '20%' }}>
            <p style={{ margin: '0 0 8px', fontWeight: 600 }}>{t('camera.unavailableTitle')}</p>
            <p style={{ margin: 0, fontSize: 12.5, opacity: 0.85 }}>{errorMessage}</p>
          </div>
        ) : (
          <>
            <video ref={videoRef} playsInline muted />
            <div className="camera-guide" />
          </>
        )}
      </div>

      <div className="modal-footer">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setFacing((f) => (f === 'environment' ? 'user' : 'environment'))}
          >
            <RefreshCw size={13} />
            {t('camera.switchCamera')}
          </button>
          {!error && (
            <span className={`badge ${sharpClass}`}>
              {t('camera.sharpnessLabel', { label: sharpLabel, value: sharpness })}
            </span>
          )}
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={handleCapture}
          disabled={!!error}
          autoFocus
        >
          <Camera size={14} />
          {t('camera.captureAndAnalyze')}
        </button>
      </div>
    </dialog>
  );
}

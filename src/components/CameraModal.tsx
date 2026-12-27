import { useEffect, useRef, useState } from 'react';
import { Camera, RefreshCw, X } from 'lucide-react';
import { estimateSharpness, rgbaToGray } from '../core/image/preprocess';

interface CameraModalProps {
  onClose: () => void;
  onCapture: (imageData: ImageData, dataUrl: string, label: string) => void;
}

export function CameraModal({ onClose, onCapture }: CameraModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [error, setError] = useState<string | null>(null);
  const [sharpness, setSharpness] = useState<number>(0);

  useEffect(() => {
    let active = true;
    const stopStream = () => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    };

    const start = async () => {
      stopStream();
      setError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('このブラウザまたは接続環境 (HTTP) ではカメラAPIが利用できません。画像ファイル指定をお試しください。');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facing }, width: { ideal: 1280 }, height: { ideal: 960 } },
          audio: false,
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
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
            ? `カメラを起動できませんでした: ${err.message}`
            : 'カメラへのアクセスが拒否されました。'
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
    onCapture(imageData, dataUrl, `カメラ撮影 (${new Date().toLocaleTimeString('ja-JP')})`);
    onClose();
  };

  const sharpLabel = sharpness > 450 ? '鮮明' : sharpness > 160 ? '標準' : 'ぼけ注意';
  const sharpClass = sharpness > 450 ? 'badge-ok' : sharpness > 160 ? 'badge-neutral' : 'badge-warn';

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="カメラ撮影">
      <div className="modal-card">
        <div className="panel-header">
          <div className="panel-title">
            <Camera size={15} />
            カメラで QR コードを撮影
          </div>
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose} aria-label="閉じる">
            <X size={15} />
          </button>
        </div>

        <div className="camera-viewport">
          {error ? (
            <div style={{ padding: 24, color: '#f8fafc', textAlign: 'center', marginTop: '20%' }}>
              <p style={{ margin: '0 0 8px', fontWeight: 600 }}>カメラを利用できません</p>
              <p style={{ margin: 0, fontSize: 12.5, opacity: 0.85 }}>{error}</p>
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
              カメラ切替
            </button>
            {!error && (
              <span className={`badge ${sharpClass}`}>
                鮮鋭度: {sharpLabel} ({sharpness})
              </span>
            )}
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleCapture}
            disabled={!!error}
          >
            <Camera size={14} />
            撮影して解析
          </button>
        </div>
      </div>
    </div>
  );
}

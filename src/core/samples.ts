import { encodeQR, type EncodeSegment } from './qr/encoder';
import type { ECLevel } from './types';

export type SamplePresetId =
  | 'standard-url'
  | 'logo-damage'
  | 'multi-mode'
  | 'v7-multiblock'
  | 'wifi-sample'
  | 'security-test'
  | 'inverted-shadow'
  | 'smudged-heavy';

export interface SamplePreset {
  id: SamplePresetId;
  label: string;
  description: string;
  ecLevel: ECLevel;
  version?: number;
  segments: EncodeSegment[];
  effect?: 'clean' | 'logo-damage' | 'inverted-shadow' | 'smudged-heavy' | 'low-contrast';
}

export const SAMPLE_PRESETS: SamplePreset[] = [
  {
    id: 'standard-url',
    label: '標準 URL',
    description: '基本的な HTTPS URL（V2-M・良好品質）',
    ecLevel: 'M',
    segments: [{ mode: 'byte', value: 'https://qr-inspector.example.jp/docs' }],
    effect: 'clean',
  },
  {
    id: 'logo-damage',
    label: 'ロゴ被り・損傷',
    description: '中央ロゴ＋汚れ＋滲み（RS訂正・不明瞭ドット確認用）',
    ecLevel: 'H',
    segments: [{ mode: 'byte', value: 'https://example.com/product/qr-h-level-recovery' }],
    effect: 'logo-damage',
  },
  {
    id: 'multi-mode',
    label: 'マルチモード混在',
    description: 'ECI + 数字 + 英数字 + 日本語 UTF-8 の混在構造',
    ecLevel: 'M',
    segments: [
      { mode: 'eci', eci: 26 },
      { mode: 'numeric', value: '20261227001' },
      { mode: 'alphanumeric', value: 'LOT-A7/' },
      { mode: 'byte', value: '検査済サンプル' },
    ],
    effect: 'clean',
  },
  {
    id: 'v7-multiblock',
    label: 'V7 高密度 (複数ブロック)',
    description: 'Version Info (BCH 18,6) + 複数RSブロック・インターリーブ',
    ecLevel: 'Q',
    version: 7,
    segments: [
      {
        mode: 'byte',
        value: 'https://example.org/iso18004/v7?blocks=6&bch=18-6&mask=auto&ec=quartile&inspect=true',
      },
    ],
    effect: 'clean',
  },
  {
    id: 'wifi-sample',
    label: 'Wi-Fi 設定',
    description: 'Wi-Fiスキーマ展開＆弱暗号(WEP)警告のテスト',
    ecLevel: 'M',
    segments: [{ mode: 'byte', value: 'WIFI:T:WEP;S:Guest_Lab_2F;P:demo12345;H:false;;' }],
    effect: 'clean',
  },
  {
    id: 'security-test',
    label: '注意URL (セキュリティ)',
    description: 'Punycode + 不可視ゼロ幅文字 + リダイレクトの検出テスト',
    ecLevel: 'M',
    segments: [
      {
        mode: 'byte',
        value: 'http://xn--80ak6aa92e.com/login\u200b?next=https://evil.example',
      },
    ],
    effect: 'clean',
  },
  {
    id: 'inverted-shadow',
    label: '白黒反転 + 影ムラ',
    description: 'ダーク背景の反転QR＋斜め照明グラデーション',
    ecLevel: 'M',
    segments: [{ mode: 'alphanumeric', value: 'INVERTED QR TEST 2026' }],
    effect: 'inverted-shadow',
  },
  {
    id: 'smudged-heavy',
    label: 'かすれ・ノイズ (実験用)',
    description: '不明瞭ドットを多数発生（閾値スライダー・イレイジャ実験用）',
    ecLevel: 'Q',
    segments: [{ mode: 'byte', value: 'Erasure RS recovery test!' }],
    effect: 'smudged-heavy',
  },
];

function deterministicRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return s / 0xffffffff;
  };
}

export function generateSampleImage(preset: SamplePreset): {
  imageData: ImageData;
  dataUrl: string;
} {
  const encoded = encodeQR(preset.segments, preset.ecLevel, {
    version: preset.version,
  });
  const dim = encoded.dimension;
  const margin = 4;
  const modPx = Math.max(8, Math.min(14, Math.floor(380 / (dim + margin * 2))));
  const size = (dim + margin * 2) * modPx;

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const isInverted = preset.effect === 'inverted-shadow';
  const bg = isInverted ? '#141923' : '#FFFFFF';
  const fg = isInverted ? '#F1F5F9' : '#111827';

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = fg;
  for (let r = 0; r < dim; r++) {
    for (let c = 0; c < dim; c++) {
      if (encoded.matrix[r][c] === 1) {
        const x = (c + margin) * modPx;
        const y = (r + margin) * modPx;
        if (preset.effect === 'logo-damage') {
          // Slightly rounded dots like stylized printed QR
          ctx.beginPath();
          ctx.roundRect(x + 0.3, y + 0.3, modPx - 0.6, modPx - 0.6, modPx * 0.22);
          ctx.fill();
        } else {
          ctx.fillRect(x, y, modPx, modPx);
        }
      }
    }
  }

  // Apply realistic visual impairments for inspection demos
  if (preset.effect === 'logo-damage') {
    // Center emblem/logo badge covering a small portion of data modules
    const cx = size / 2;
    const cy = size / 2;
    const box = modPx * 5.2;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.roundRect(cx - box / 2, cy - box / 2, box, box, modPx * 0.8);
    ctx.fill();
    ctx.strokeStyle = '#0F4C81';
    ctx.lineWidth = Math.max(2, modPx * 0.32);
    ctx.stroke();
    ctx.fillStyle = '#0F4C81';
    ctx.font = `bold ${Math.round(modPx * 1.9)}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('QR', cx, cy + 1);

    // Subtle smudge spot near lower-right quadrant
    const grd = ctx.createRadialGradient(
      size * 0.72,
      size * 0.74,
      modPx * 0.5,
      size * 0.72,
      size * 0.74,
      modPx * 3.1
    );
    grd.addColorStop(0, 'rgba(130, 136, 145, 0.78)');
    grd.addColorStop(0.6, 'rgba(160, 165, 175, 0.38)');
    grd.addColorStop(1, 'rgba(160, 165, 175, 0)');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, size, size);

    // Flip one Format Info dot in Copy A to reliably demonstrate BCH(15,5) repair
    ctx.fillStyle = encoded.matrix[8][0] === 1 ? '#FFFFFF' : '#111827';
    ctx.fillRect((margin + 0) * modPx, (margin + 8) * modPx, modPx, modPx);
  } else if (preset.effect === 'inverted-shadow') {
    // Diagonal lighting gradient
    const grd = ctx.createLinearGradient(0, 0, size, size);
    grd.addColorStop(0, 'rgba(255,255,255,0.16)');
    grd.addColorStop(0.5, 'rgba(0,0,0,0)');
    grd.addColorStop(1, 'rgba(0,0,0,0.34)');
    ctx.fillStyle = grd;
    ctx.fillRect(0, 0, size, size);
  } else if (preset.effect === 'smudged-heavy') {
    const rand = deterministicRand(20261227);
    // Low-contrast print veil
    ctx.fillStyle = 'rgba(220, 224, 230, 0.22)';
    ctx.fillRect(0, 0, size, size);

    // Add scattered ambiguous smudges (semi-transparent gray dots) over data region
    for (let i = 0; i < 16; i++) {
      const r = 9 + Math.floor(rand() * (dim - 10));
      const c = 9 + Math.floor(rand() * (dim - 10));
      const px = (c + margin) * modPx;
      const py = (r + margin) * modPx;
      ctx.fillStyle = encoded.matrix[r][c] === 1 ? 'rgba(180,185,192,0.86)' : 'rgba(95,102,115,0.78)';
      ctx.fillRect(px + 0.5, py + 0.5, modPx - 1, modPx - 1);
    }

    // Add mild Gaussian-like pixel grain
    const img = ctx.getImageData(0, 0, size, size);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (rand() - 0.5) * 34;
      d[i] = Math.max(0, Math.min(255, d[i] + n));
      d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
      d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
    }
    ctx.putImageData(img, 0, 0);
  }

  return {
    imageData: ctx.getImageData(0, 0, size, size),
    dataUrl: canvas.toDataURL('image/png'),
  };
}

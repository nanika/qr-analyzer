import { useState } from 'react';
import type { QRAnalysisResult } from '../../core/types';

interface RawHexTabProps {
  analysis: QRAnalysisResult;
  selectedCodewordIndex: number | null;
  onSelectCodeword: (idx: number | null) => void;
}

export function RawHexTab({
  analysis,
  selectedCodewordIndex,
  onSelectCodeword,
}: RawHexTabProps) {
  const [order, setOrder] = useState<'interleaved' | 'blocks'>('interleaved');
  const [showCorrected, setShowCorrected] = useState(true);

  if (analysis.codewords.length === 0) {
    return (
      <div className="empty-state">
        コードワードデータがありません。
      </div>
    );
  }

  const ordered =
    order === 'interleaved'
      ? analysis.codewords
      : [...analysis.codewords].sort((a, b) =>
          a.blockIndex !== b.blockIndex
            ? a.blockIndex - b.blockIndex
            : a.blockCodewordIndex - b.blockCodewordIndex
        );

  const selectedCw =
    selectedCodewordIndex !== null ? analysis.codewords[selectedCodewordIndex] : undefined;

  return (
    <div>
      <div className="section-block">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'space-between', marginBottom: 10 }}>
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              type="button"
              className={`btn btn-sm ${order === 'interleaved' ? 'btn-active' : ''}`}
              onClick={() => setOrder('interleaved')}
            >
              配置順 (インターリーブ)
            </button>
            <button
              type="button"
              className={`btn btn-sm ${order === 'blocks' ? 'btn-active' : ''}`}
              onClick={() => setOrder('blocks')}
            >
              ブロック順 (デインターリーブ)
            </button>
          </div>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={showCorrected}
              onChange={(e) => setShowCorrected(e.target.checked)}
            />
            訂正後の値を表示
          </label>
        </div>

        {/* Selected Codeword Inspector */}
        {selectedCw && (
          <div className="segment-item" style={{ marginBottom: 10, borderColor: 'var(--accent)', background: 'var(--accent-soft)' }}>
            <div className="segment-top">
              <strong className="mono">
                CW #{selectedCw.interleavedIndex} · Block {selectedCw.blockIndex}:{selectedCw.blockCodewordIndex} ({selectedCw.isEC ? 'EC' : 'Data'})
              </strong>
              <button type="button" className="btn btn-sm" onClick={() => onSelectCodeword(null)}>
                解除
              </button>
            </div>
            <div className="mono" style={{ fontSize: 11.5 }}>
              観測値: 0x{selectedCw.observedValue.toString(16).toUpperCase().padStart(2, '0')} ({selectedCw.observedValue.toString(2).padStart(8, '0')})
              {' → '}
              訂正後: 0x{selectedCw.correctedValue.toString(16).toUpperCase().padStart(2, '0')} ({selectedCw.correctedValue.toString(2).padStart(8, '0')})
              {selectedCw.ambiguousBits > 0 && ` · 不明瞭 ${selectedCw.ambiguousBits}/8 bit`}
            </div>
          </div>
        )}

        <div className="hex-grid">
          {ordered.map((cw) => {
            const val = showCorrected ? cw.correctedValue : cw.observedValue;
            const classes = ['hex-cell'];
            if (cw.isEC) classes.push('is-ec');
            if (cw.wasCorrected) classes.push('is-corrected');
            if (cw.ambiguousBits > 0) classes.push('is-ambiguous');
            if (selectedCodewordIndex === cw.interleavedIndex) classes.push('is-selected');
            return (
              <button
                key={cw.interleavedIndex}
                type="button"
                className={classes.join(' ')}
                onClick={() =>
                  onSelectCodeword(
                    selectedCodewordIndex === cw.interleavedIndex ? null : cw.interleavedIndex
                  )
                }
                title={`CW #${cw.interleavedIndex} (B${cw.blockIndex}:${cw.blockCodewordIndex}) ${cw.isEC ? 'EC' : 'Data'}${cw.wasCorrected ? ' [訂正済]' : ''}`}
              >
                <span className="hex-idx">
                  {order === 'interleaved' ? cw.interleavedIndex : `B${cw.blockIndex}:${cw.blockCodewordIndex}`}
                </span>
                {val.toString(16).toUpperCase().padStart(2, '0')}
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 11, color: 'var(--text-muted)', marginTop: 10 }}>
          <span>白: データCW</span>
          <span style={{ color: '#0369a1' }}>青: EC(RS)CW</span>
          <span style={{ color: '#b91c1c' }}>赤: RS訂正済</span>
          <span style={{ color: '#b45309' }}>橙下線: 不明瞭ドット含</span>
          <span>クリックでビューア上の8セルを強調表示</span>
        </div>
      </div>
    </div>
  );
}

import type { QRAnalysisResult, SegmentMode } from '../../core/types';

interface SegmentsTabProps {
  analysis: QRAnalysisResult;
}

const MODE_COLORS: Record<SegmentMode, string> = {
  numeric: '#0284c7',
  alphanumeric: '#0d9488',
  byte: '#0f4c81',
  kanji: '#be185d',
  eci: '#7c3aed',
  structuredAppend: '#6366f1',
  fnc1First: '#ca8a04',
  fnc1Second: '#ca8a04',
  terminator: '#94a3b8',
  unknown: '#dc2626',
};

export function SegmentsTab({ analysis }: SegmentsTabProps) {
  const bs = analysis.bitstream;
  if (!bs) {
    return (
      <div className="empty-state">
        ビットストリームデータがまだ取得されていません。
      </div>
    );
  }

  const paddingHex = bs.paddingBytes.map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
  const unusedPadBits = bs.paddingBytes.length * 8;

  return (
    <div>
      {/* Proportional Timeline Bar */}
      <div className="section-block">
        <div className="section-heading">
          <span>ビットストリーム構造 ({bs.totalDataBitsCapacity} bit)</span>
          <span className="mono" style={{ fontSize: 11 }}>
            使用 {bs.usedBits} bit ({(bs.utilizationRatio * 100).toFixed(1)}%)
          </span>
        </div>
        <div className="stacked-bar" style={{ height: 18 }}>
          {bs.segments.map((seg) => (
            <div
              key={seg.index}
              className="bar-seg"
              style={{
                width: `${(seg.bitLength / Math.max(1, bs.totalDataBitsCapacity)) * 100}%`,
                background: MODE_COLORS[seg.mode],
              }}
              title={`${seg.modeLabel}: ${seg.bitLength} bit`}
            />
          ))}
          {unusedPadBits > 0 && (
            <div
              className="bar-seg"
              style={{
                width: `${(unusedPadBits / Math.max(1, bs.totalDataBitsCapacity)) * 100}%`,
                background: '#e2e8f0',
              }}
              title={`パディング: ${unusedPadBits} bit`}
            />
          )}
        </div>
      </div>

      {/* Segment Cards */}
      <div className="section-block">
        <h3 className="section-heading">セグメント分解 ({bs.segments.length} 個)</h3>
        <div className="segment-list">
          {bs.segments.map((seg) => (
            <div key={seg.index} className="segment-item">
              <div className="segment-top">
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                  <span
                    className="legend-swatch"
                    style={{ background: MODE_COLORS[seg.mode] }}
                  />
                  #{seg.index + 1} {seg.modeLabel}
                </span>
                <span className="badge badge-neutral mono">
                  mode {seg.modeBits} · {seg.bitLength} bit
                </span>
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 4 }}>
                オフセット <span className="mono">{seg.bitOffset}</span>
                {seg.countBitsLength > 0 && (
                  <>
                    {' '}· 文字数指示子 <span className="mono">{seg.countBitsLength} bit</span> (値:{' '}
                    <span className="mono">{seg.charCount}</span>)
                  </>
                )}
                {seg.eciName && <> · 文字集合: <strong>{seg.eciName}</strong></>}
                {seg.structuredAppend && (
                  <> · 連結 {seg.structuredAppend.sequenceIndex}/{seg.structuredAppend.totalCount} (パリティ 0x{seg.structuredAppend.parity.toString(16).toUpperCase()})</>
                )}
              </div>
              {seg.text && (
                <div className="decoded-box" style={{ padding: '6px 8px', fontSize: 12, marginBottom: 4 }}>
                  {seg.text}
                </div>
              )}
              <div className="segment-bits">
                bits: {seg.rawBitsPreview}
                {seg.bitLength > 64 ? '…' : ''}
              </div>
              {seg.warning && (
                <div style={{ marginTop: 4, fontSize: 11, color: '#b91c1c' }}>{seg.warning}</div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Padding & Remainder */}
      <div className="section-block">
        <h3 className="section-heading">終端・パディング・剰余ビット検証</h3>
        <div className="kv-grid">
          <div className="kv-item">
            <div className="kv-label">終端パターン (0000)</div>
            <div className="kv-value">
              {bs.terminatorPresent ? 'あり (正常)' : 'なし (容量境界)'}
            </div>
          </div>
          <div className="kv-item">
            <div className="kv-label">パディング (0xEC / 0x11 交互)</div>
            <div className="kv-value">
              {bs.paddingBytes.length === 0
                ? '未使用 (0 B)'
                : bs.paddingValid
                  ? `正常 (${bs.paddingBytes.length} B)`
                  : '非標準値あり'}
            </div>
            {paddingHex && (
              <div className="kv-sub mono" style={{ fontSize: 10, wordBreak: 'break-all' }}>
                {paddingHex.slice(0, 60)}{paddingHex.length > 60 ? '…' : ''}
              </div>
            )}
          </div>
          <div className="kv-item">
            <div className="kv-label">剰余ビット (Remainder)</div>
            <div className="kv-value">{bs.remainderBitCount} bit</div>
            <div className="kv-sub mono">
              {bs.remainderBitCount > 0 ? bs.remainderBits.join('') : 'なし'}
            </div>
          </div>
        </div>
      </div>

      {/* Multi-encoding Comparison */}
      <div className="section-block">
        <h3 className="section-heading">文字コード解釈比較 (文字化け確認用)</h3>
        <table className="data-table">
          <thead>
            <tr>
              <th>文字コード</th>
              <th>デコード結果</th>
              <th>状態</th>
            </tr>
          </thead>
          <tbody>
            {bs.encodingVariants.map((v) => (
              <tr key={v.encoding} className={v.recommended ? 'highlight-row' : undefined}>
                <td className="mono" style={{ whiteSpace: 'nowrap', fontWeight: v.recommended ? 700 : 400 }}>
                  {v.label}
                </td>
                <td className="mono" style={{ wordBreak: 'break-all', fontSize: 11.5 }}>
                  {v.text || '(空)'}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {v.recommended ? (
                    <span className="badge badge-ok">推奨</span>
                  ) : v.replacementCount > 0 ? (
                    <span className="badge badge-warn">置換 {v.replacementCount}</span>
                  ) : (
                    <span className="badge badge-neutral">有効</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

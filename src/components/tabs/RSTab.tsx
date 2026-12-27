import { FlaskConical } from 'lucide-react';
import type { ErasureSimulationResult, QRAnalysisResult } from '../../core/types';

interface RSTabProps {
  analysis: QRAnalysisResult;
  erasureEnabled: boolean;
  onToggleErasure: (enabled: boolean) => void;
  erasureThreshold: number;
  onErasureThresholdChange: (val: number) => void;
  erasureResult: ErasureSimulationResult | null;
}

export function RSTab({
  analysis,
  erasureEnabled,
  onToggleErasure,
  erasureThreshold,
  onErasureThresholdChange,
  erasureResult,
}: RSTabProps) {
  if (analysis.rsBlocks.length === 0) {
    return (
      <div className="empty-state">
        Reed-Solomon ブロック情報がありません。
      </div>
    );
  }

  const usedRatio =
    analysis.totalErrorCapacity > 0
      ? Math.min(1, analysis.totalCorrectedCodewords / analysis.totalErrorCapacity)
      : 0;

  return (
    <div>
      {/* Overall Capacity Bar */}
      <div className="section-block">
        <div className="section-heading">
          <span>Reed-Solomon 誤り訂正 (GF(2⁸), 0x11D)</span>
          <span className="mono" style={{ fontSize: 11 }}>
            実訂正 {analysis.totalCorrectedCodewords} / 限界 {analysis.totalErrorCapacity} CW
          </span>
        </div>
        <div className="stacked-bar" style={{ height: 14, marginBottom: 6 }}>
          <div
            className="bar-seg"
            style={{
              width: `${usedRatio * 100}%`,
              background: usedRatio > 0.75 ? '#dc2626' : usedRatio > 0.35 ? '#d97706' : '#059669',
            }}
          />
        </div>
        <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
          修復されたモジュール数: <strong className="mono">{analysis.totalCorrectedBits}</strong> ドット
          {analysis.totalCorrectedBits > 0 && '（「RS訂正 Diff」レイヤーで赤枠表示されます）'}
        </div>
      </div>

      {/* Block Breakdown Table */}
      <div className="section-block">
        <h3 className="section-heading">ブロック分割・復号結果 ({analysis.rsBlocks.length} ブロック)</h3>
        <table className="data-table">
          <thead>
            <tr>
              <th>Blk</th>
              <th>Grp</th>
              <th>データ/EC</th>
              <th>誤り数/限界</th>
              <th>状態</th>
            </tr>
          </thead>
          <tbody>
            {analysis.rsBlocks.map((b) => (
              <tr key={b.blockIndex}>
                <td className="mono">#{b.blockIndex}</td>
                <td className="mono">G{b.group}</td>
                <td className="mono">{b.dataCodewords} / {b.ecCodewords} B</td>
                <td className="mono">
                  {b.errorCount} / {b.maxCorrectableErrors}
                </td>
                <td>
                  {b.success ? (
                    b.hasErrors ? (
                      <span className="badge badge-warn">訂正済</span>
                    ) : (
                      <span className="badge badge-ok">無誤り</span>
                    )
                  ) : (
                    <span className="badge badge-err">不能</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Detailed Syndromes & Error Corrections */}
      {analysis.rsBlocks.some((b) => b.hasErrors) && (
        <div className="section-block">
          <h3 className="section-heading">シンドローム &amp; 訂正詳細</h3>
          <div className="segment-list">
            {analysis.rsBlocks
              .filter((b) => b.hasErrors)
              .map((b) => (
                <div key={b.blockIndex} className="segment-item">
                  <div className="segment-top">
                    <strong className="mono">Block #{b.blockIndex}</strong>
                    <span className={`badge ${b.success ? 'badge-warn' : 'badge-err'}`}>
                      {b.success ? `${b.errorCount} バイト訂正` : b.uncorrectableReason ?? '復号失敗'}
                    </span>
                  </div>
                  <div className="segment-bits" style={{ marginBottom: 4 }}>
                    シンドローム S: [{b.syndromes.map((s) => s.toString(16).toUpperCase().padStart(2, '0')).join(' ')}]
                  </div>
                  {b.errorPositions.length > 0 && (
                    <div className="segment-bits">
                      訂正箇所:{' '}
                      {b.errorPositions
                        .map(
                          (pos, idx) =>
                            `cw[${pos}](0x${b.observedBytes[pos].toString(16).toUpperCase().padStart(2, '0')}→0x${b.correctedBytes[pos].toString(16).toUpperCase().padStart(2, '0')}, ⊕0x${(b.errorMagnitudes[idx] ?? 0).toString(16).toUpperCase().padStart(2, '0')})`
                        )
                        .join(', ')}
                    </div>
                  )}
                </div>
              ))}
          </div>
        </div>
      )}

      {/* Interactive Erasure Decoding Simulation Lab */}
      <div className="erasure-panel">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
          <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
            <FlaskConical size={14} style={{ color: 'var(--accent)' }} />
            イレイジャ（消失）復号シミュレーション
          </strong>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={erasureEnabled}
              onChange={(e) => onToggleErasure(e.target.checked)}
            />
            ビューアに消失枠表示
          </label>
        </div>

        <p style={{ margin: '0 0 8px', fontSize: 11.5, color: 'var(--text-secondary)' }}>
          「不明瞭」ドットを含むコードワードを既知の消失（Erasure）として扱い、
          未知誤りの2倍の効率（2e + s ≤ EC数）で RS 復号を試みます。
        </p>

        <div className="slider-group" style={{ marginBottom: 10 }}>
          <label>
            <span>消失扱い条件（1バイト内の不明瞭ドット数 ≥）</span>
            <span className="mono">{erasureThreshold} / 8 bit</span>
          </label>
          <input
            type="range"
            min={1}
            max={8}
            value={erasureThreshold}
            onChange={(e) => onErasureThresholdChange(Number(e.target.value))}
          />
        </div>

        {erasureResult && (
          <div style={{ fontSize: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <span>
                消失指定: <strong className="mono">{erasureResult.totalErasedCodewords}</strong> CW
                {' '}(各ブロック: [{erasureResult.erasedCodewordsPerBlock.join(', ')}])
              </span>
              <span className={`badge ${erasureResult.allBlocksDecoded ? 'badge-ok' : 'badge-err'}`}>
                {erasureResult.allBlocksDecoded ? '復号成功' : '消失/誤り超過'}
              </span>
            </div>
            {erasureResult.allBlocksDecoded && erasureResult.decodedTextPreview && (
              <div className="decoded-box" style={{ fontSize: 11.5, padding: '6px 8px' }}>
                {erasureResult.decodedTextPreview}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

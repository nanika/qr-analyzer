import { useTranslation } from 'react-i18next';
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
  const { t } = useTranslation();

  if (analysis.rsBlocks.length === 0) {
    return (
      <div className="empty-state">
        {t('rs.empty')}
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
          <span>{t('rs.heading')}</span>
          <span className="mono" style={{ fontSize: 11 }}>
            {t('rs.correctedSummary', {
              corrected: analysis.totalCorrectedCodewords,
              capacity: analysis.totalErrorCapacity,
            })}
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
          {t('rs.repairedBitsPrefix')} <strong className="mono">{analysis.totalCorrectedBits}</strong>{' '}
          {t('rs.repairedBitsUnit', { count: analysis.totalCorrectedBits })}
          {analysis.totalCorrectedBits > 0 && t('rs.repairedBitsHint')}
        </div>
      </div>

      {/* Block Breakdown Table */}
      <div className="section-block">
        <h3 className="section-heading">{t('rs.blocksHeading', { count: analysis.rsBlocks.length })}</h3>
        <table className="data-table">
          <thead>
            <tr>
              <th>{t('rs.colBlock')}</th>
              <th>{t('rs.colGroup')}</th>
              <th>{t('rs.colDataEc')}</th>
              <th>{t('rs.colErrors')}</th>
              <th>{t('rs.colStatus')}</th>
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
                      <span className="badge badge-warn">{t('rs.statusCorrected')}</span>
                    ) : (
                      <span className="badge badge-ok">{t('rs.statusClean')}</span>
                    )
                  ) : (
                    <span className="badge badge-err">{t('rs.statusFailed')}</span>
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
          <h3 className="section-heading">{t('rs.syndromesHeading')}</h3>
          <div className="segment-list">
            {analysis.rsBlocks
              .filter((b) => b.hasErrors)
              .map((b) => (
                <div key={b.blockIndex} className="segment-item">
                  <div className="segment-top">
                    <strong className="mono">Block #{b.blockIndex}</strong>
                    <span className={`badge ${b.success ? 'badge-warn' : 'badge-err'}`}>
                      {b.success
                        ? t('rs.bytesFixed', { count: b.errorCount })
                        : b.uncorrectableReason ?? t('rs.decodeFailed')}
                    </span>
                  </div>
                  <div className="segment-bits" style={{ marginBottom: 4 }}>
                    {t('rs.syndromesPrefix')} [{b.syndromes.map((s) => s.toString(16).toUpperCase().padStart(2, '0')).join(' ')}]
                  </div>
                  {b.errorPositions.length > 0 && (
                    <div className="segment-bits">
                      {t('rs.positionsPrefix')}{' '}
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
            {t('rs.erasureTitle')}
          </strong>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={erasureEnabled}
              onChange={(e) => onToggleErasure(e.target.checked)}
            />
            {t('rs.erasureToggle')}
          </label>
        </div>

        <p style={{ margin: '0 0 8px', fontSize: 11.5, color: 'var(--text-secondary)' }}>
          {t('rs.erasureDesc')}
        </p>

        <div className="slider-group" style={{ marginBottom: 10 }}>
          <label>
            <span>{t('rs.erasureThresholdLabel')}</span>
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
                {t('rs.erasureCountPrefix')} <strong className="mono">{erasureResult.totalErasedCodewords}</strong> CW{' '}
                {t('rs.erasurePerBlock', { list: erasureResult.erasedCodewordsPerBlock.join(', ') })}
              </span>
              <span className={`badge ${erasureResult.allBlocksDecoded ? 'badge-ok' : 'badge-err'}`}>
                {erasureResult.allBlocksDecoded ? t('rs.erasureSuccess') : t('rs.erasureExceeded')}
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

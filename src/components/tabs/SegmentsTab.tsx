import { useTranslation } from 'react-i18next';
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
  const { t } = useTranslation();
  const bs = analysis.bitstream;
  if (!bs) {
    return (
      <div className="empty-state">
        {t('segments.empty')}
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
          <span>{t('segments.structureHeading', { capacity: bs.totalDataBitsCapacity })}</span>
          <span className="mono" style={{ fontSize: 11 }}>
            {t('segments.usedBits', {
              used: bs.usedBits,
              pct: (bs.utilizationRatio * 100).toFixed(1),
            })}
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
              title={t('segments.paddingTitle', { bits: unusedPadBits })}
            />
          )}
        </div>
      </div>

      {/* Segment Cards */}
      <div className="section-block">
        <h3 className="section-heading">{t('segments.segmentsHeading', { count: bs.segments.length })}</h3>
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
                {t('segments.offset')} <span className="mono">{seg.bitOffset}</span>
                {seg.countBitsLength > 0 && (
                  <>
                    {' '}· {t('segments.charCountIndicator')} <span className="mono">{seg.countBitsLength} bit</span> ({t('segments.value')}{' '}
                    <span className="mono">{seg.charCount}</span>)
                  </>
                )}
                {seg.eciName && <> · {t('segments.charset')} <strong>{seg.eciName}</strong></>}
                {seg.structuredAppend && (
                  <>
                    {' '}·{' '}
                    {t('segments.structuredAppend', {
                      seq: seg.structuredAppend.sequenceIndex,
                      total: seg.structuredAppend.totalCount,
                      parity: seg.structuredAppend.parity.toString(16).toUpperCase(),
                    })}
                  </>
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
        <h3 className="section-heading">{t('segments.paddingHeading')}</h3>
        <div className="kv-grid">
          <div className="kv-item">
            <div className="kv-label">{t('segments.terminatorLabel')}</div>
            <div className="kv-value">
              {bs.terminatorPresent ? t('segments.terminatorPresent') : t('segments.terminatorAbsent')}
            </div>
          </div>
          <div className="kv-item">
            <div className="kv-label">{t('segments.paddingLabel')}</div>
            <div className="kv-value">
              {bs.paddingBytes.length === 0
                ? t('segments.paddingUnused')
                : bs.paddingValid
                  ? t('segments.paddingValid', { count: bs.paddingBytes.length })
                  : t('segments.paddingInvalid')}
            </div>
            {paddingHex && (
              <div className="kv-sub mono" style={{ fontSize: 10, wordBreak: 'break-all' }}>
                {paddingHex.slice(0, 60)}{paddingHex.length > 60 ? '…' : ''}
              </div>
            )}
          </div>
          <div className="kv-item">
            <div className="kv-label">{t('segments.remainderLabel')}</div>
            <div className="kv-value">{bs.remainderBitCount} bit</div>
            <div className="kv-sub mono">
              {bs.remainderBitCount > 0 ? bs.remainderBits.join('') : t('segments.none')}
            </div>
          </div>
        </div>
      </div>

      {/* Multi-encoding Comparison */}
      <div className="section-block">
        <h3 className="section-heading">{t('segments.encodingHeading')}</h3>
        <table className="data-table">
          <thead>
            <tr>
              <th>{t('segments.encodingCol')}</th>
              <th>{t('segments.decodedCol')}</th>
              <th>{t('segments.statusCol')}</th>
            </tr>
          </thead>
          <tbody>
            {bs.encodingVariants.map((v) => (
              <tr key={v.encoding} className={v.recommended ? 'highlight-row' : undefined}>
                <td className="mono" style={{ whiteSpace: 'nowrap', fontWeight: v.recommended ? 700 : 400 }}>
                  {v.label}
                </td>
                <td className="mono" style={{ wordBreak: 'break-all', fontSize: 11.5 }}>
                  {v.text || t('segments.emptyText')}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {v.recommended ? (
                    <span className="badge badge-ok">{t('segments.recommended')}</span>
                  ) : v.replacementCount > 0 ? (
                    <span className="badge badge-warn">{t('segments.replacements', { count: v.replacementCount })}</span>
                  ) : (
                    <span className="badge badge-neutral">{t('segments.valid')}</span>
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

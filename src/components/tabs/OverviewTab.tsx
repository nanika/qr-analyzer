import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { QRAnalysisResult } from '../../core/types';
import { EC_LEVEL_INFO, MASK_FORMULAS } from '../../core/qr/tables';

interface OverviewTabProps {
  analysis: QRAnalysisResult;
}

export function OverviewTab({ analysis }: OverviewTabProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const text = analysis.bitstream?.primaryText ?? '';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failure
    }
  };

  const ecInfo = analysis.ecLevel ? EC_LEVEL_INFO[analysis.ecLevel] : undefined;
  const fmt = analysis.formatInfo;
  const ver = analysis.versionInfo;
  const payload = analysis.payload;

  return (
    <div>
      {/* Decoded Value */}
      <div className="section-block">
        <div className="section-heading">
          <span>
            {t('overview.payloadHeading')} {payload ? `— ${payload.schemaLabel}` : ''}
          </span>
          {text && (
            <button type="button" className="btn btn-sm" onClick={handleCopy}>
              {copied ? <Check size={12} /> : <Copy size={12} />}
              {copied ? t('overview.copied') : t('overview.copy')}
            </button>
          )}
        </div>
        {text ? (
          <div className="decoded-box">{text}</div>
        ) : (
          <div className="decoded-box" style={{ color: 'var(--text-muted)' }}>
            {analysis.stage === 'failed-detection'
              ? t('overview.noDataFailedDetection')
              : t('overview.noDataPartial')}
          </div>
        )}
      </div>

      {/* Parsed Schema Fields */}
      {payload && payload.fields.length > 0 && (
        <div className="section-block">
          <h3 className="section-heading">{t('overview.structuredFields')}</h3>
          <table className="data-table">
            <tbody>
              {payload.fields.map((f, i) => (
                <tr key={i}>
                  <th style={{ width: '34%' }}>{f.label}</th>
                  <td className="mono" style={{ wordBreak: 'break-all' }}>{f.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Security Inspection */}
      {payload && (
        <div className="section-block">
          <h3 className="section-heading">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              {payload.findings.some((f) => f.severity === 'danger' || f.severity === 'warning')
                ? <ShieldAlert size={13} />
                : <ShieldCheck size={13} />}
              {t('overview.securityHeading')}
            </span>
          </h3>
          {payload.findings.map((f, i) => (
            <div key={i} className={`finding-item ${f.severity}`}>
              <div className="finding-title">{f.title}</div>
              <div className="finding-detail">{f.detail}</div>
            </div>
          ))}
          {payload.specialChars.length > 0 && (
            <table className="data-table" style={{ marginTop: 8 }}>
              <thead>
                <tr>
                  <th>{t('overview.specialChars.index')}</th>
                  <th>{t('overview.specialChars.codePoint')}</th>
                  <th>{t('overview.specialChars.category')}</th>
                  <th>{t('overview.specialChars.name')}</th>
                </tr>
              </thead>
              <tbody>
                {payload.specialChars.slice(0, 12).map((ch, i) => (
                  <tr key={i}>
                    <td className="mono">#{ch.index}</td>
                    <td className="mono">{ch.codePoint}</td>
                    <td>{ch.category}</td>
                    <td>{ch.name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* Core Metadata */}
      <div className="section-block">
        <h3 className="section-heading">{t('overview.metadataHeading')}</h3>
        <div className="kv-grid">
          <div className="kv-item">
            <div className="kv-label">{t('overview.symbolVersion')}</div>
            <div className="kv-value">
              {analysis.version ? `Model 2 · V${analysis.version}` : t('overview.undetermined')}
            </div>
            <div className="kv-sub">
              {analysis.dimension > 0
                ? t('overview.modulesDots', {
                    dim: analysis.dimension,
                    total: analysis.dimension * analysis.dimension,
                  })
                : '-'}
            </div>
          </div>

          <div className="kv-item">
            <div className="kv-label">{t('overview.ecLevel')}</div>
            <div className="kv-value">{ecInfo ? ecInfo.label : t('overview.undetermined')}</div>
            <div className="kv-sub">
              {ecInfo
                ? t('overview.ecRecoverySub', {
                    approx: ecInfo.approxRecovery,
                    corrected: analysis.totalCorrectedCodewords,
                    capacity: analysis.totalErrorCapacity,
                  })
                : '-'}
            </div>
          </div>

          <div className="kv-item">
            <div className="kv-label">{t('overview.maskPattern')}</div>
            <div className="kv-value">
              {analysis.maskPattern !== undefined ? `Pattern #${analysis.maskPattern}` : t('overview.undetermined')}
            </div>
            <div className="kv-sub mono" style={{ fontSize: 10 }}>
              {analysis.maskPattern !== undefined ? MASK_FORMULAS[analysis.maskPattern] : '-'}
            </div>
          </div>

          <div className="kv-item">
            <div className="kv-label">{t('overview.capacityUsage')}</div>
            <div className="kv-value">
              {analysis.bitstream
                ? `${(analysis.bitstream.utilizationRatio * 100).toFixed(1)}%`
                : '-'}
            </div>
            <div className="kv-sub">
              {analysis.bitstream
                ? `${analysis.bitstream.usedBits} / ${analysis.bitstream.totalDataBitsCapacity} bit`
                : '-'}
            </div>
          </div>

          {fmt && (
            <div className="kv-item">
              <div className="kv-label">{t('overview.formatInfo')}</div>
              <div className="kv-value">
                {fmt.valid ? t('overview.valid') : t('overview.corrupted')}{' '}
                {fmt.copiesMatch ? t('overview.copiesMatch') : t('overview.copiesRepaired')}
              </div>
              <div className="kv-sub mono" style={{ fontSize: 10 }}>
                A:{fmt.rawBinaryA} (d={fmt.hammingDistanceA})
                <br />
                B:{fmt.rawBinaryB} (d={fmt.hammingDistanceB})
              </div>
            </div>
          )}

          <div className="kv-item">
            <div className="kv-label">{t('overview.versionInfo')}</div>
            <div className="kv-value">
              {ver?.applicable
                ? `${ver.valid ? t('overview.valid') : t('overview.corrupted')} (V${ver.version})`
                : t('overview.versionNotApplicable')}
            </div>
            <div className="kv-sub mono" style={{ fontSize: 10 }}>
              {ver?.applicable
                ? t('overview.versionMatchSub', {
                    match: ver.copiesMatch ? t('overview.yes') : t('overview.no'),
                    dA: ver.hammingDistanceA,
                    dB: ver.hammingDistanceB,
                  })
                : t('overview.versionApplicableNote')}
            </div>
          </div>

          <div className="kv-item">
            <div className="kv-label">{t('overview.detectionMethod')}</div>
            <div className="kv-value" style={{ fontSize: 12 }}>
              {analysis.detection?.method === 'jsqr-fallback'
                ? t('overview.methodJsqr')
                : analysis.detection?.method === 'custom-finder'
                  ? t('overview.methodCustom')
                  : t('overview.methodSynthetic')}
            </div>
            <div className="kv-sub">
              {t('overview.flagsSub', {
                inverted: analysis.detection?.inverted ? t('overview.yes') : t('overview.no'),
                mirrored: analysis.detection?.mirrored ? t('overview.yes') : t('overview.no'),
              })}
            </div>
          </div>

          <div className="kv-item">
            <div className="kv-label">{t('overview.moduleWidthTime')}</div>
            <div className="kv-value">
              {analysis.detection
                ? `${analysis.detection.estimatedModuleSizePx.toFixed(1)} px`
                : '-'}
            </div>
            <div className="kv-sub">
              {t('overview.imageSizeTime', {
                w: analysis.imageWidth,
                h: analysis.imageHeight,
                ms: analysis.elapsedMs.toFixed(1),
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Warnings */}
      {analysis.warnings.length > 0 && (
        <div className="section-block">
          <h3 className="section-heading">{t('overview.warningsHeading')}</h3>
          {analysis.warnings.map((w, i) => (
            <div key={i} className="finding-item warning">
              <div className="finding-detail">{w}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

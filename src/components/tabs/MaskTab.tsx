import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { QRAnalysisResult } from '../../core/types';
import { evaluateMask } from '../../core/qr/tables';

interface MaskTabProps {
  analysis: QRAnalysisResult;
}

function MiniMaskPattern({ mask }: { mask: number }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const size = 12;
    const cell = c.width / size;
    for (let r = 0; r < size; r++) {
      for (let col = 0; col < size; col++) {
        ctx.fillStyle = evaluateMask(mask, r, col) ? '#0f4c81' : '#f1f5f9';
        ctx.fillRect(col * cell, r * cell, cell, cell);
      }
    }
  }, [mask]);

  return (
    <canvas
      ref={ref}
      width={60}
      height={60}
      style={{ width: 52, height: 52, borderRadius: 3, border: '1px solid var(--border)', display: 'block', margin: '0 auto 4px' }}
    />
  );
}

export function MaskTab({ analysis }: MaskTabProps) {
  const { t } = useTranslation();

  if (analysis.maskPenalties.length === 0) {
    return (
      <div className="empty-state">
        {t('mask.empty')}
      </div>
    );
  }

  const actual = analysis.maskPenalties.find((m) => m.isActual);
  const optimal = analysis.maskPenalties.find((m) => m.isOptimal);

  return (
    <div>
      <div className="section-block">
        <div className="section-heading">
          <span>{t('mask.previewHeading')}</span>
          {actual && (
            <span className={`badge ${actual.isOptimal ? 'badge-ok' : 'badge-neutral'}`}>
              {actual.isOptimal
                ? t('mask.actualOptimal', { mask: actual.mask })
                : t('mask.actualSuboptimal', { mask: actual.mask, optimal: optimal?.mask ?? '?' })}
            </span>
          )}
        </div>
        <div className="mask-grid">
          {analysis.maskPenalties.map((m) => (
            <div
              key={m.mask}
              className={`mask-card ${m.isActual ? 'actual' : ''} ${m.isOptimal ? 'optimal' : ''}`}
            >
              <MiniMaskPattern mask={m.mask} />
              <div className="mono" style={{ fontSize: 11, fontWeight: 700 }}>
                #{m.mask}
                {m.isActual ? ' ★' : ''}
              </div>
              <div className="mono" style={{ fontSize: 10, color: 'var(--text-secondary)' }}>
                {m.total} pt
              </div>
            </div>
          ))}
        </div>
      </div>

      <div className="section-block">
        <h3 className="section-heading">{t('mask.tableHeading')}</h3>
        <div style={{ overflowX: 'auto' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>{t('mask.colMask')}</th>
                <th style={{ whiteSpace: 'pre-line' }}>{t('mask.colR1')}</th>
                <th style={{ whiteSpace: 'pre-line' }}>{t('mask.colR2')}</th>
                <th style={{ whiteSpace: 'pre-line' }}>{t('mask.colR3')}</th>
                <th style={{ whiteSpace: 'pre-line' }}>{t('mask.colR4')}</th>
                <th>{t('mask.colTotal')}</th>
                <th>{t('mask.colDarkRatio')}</th>
              </tr>
            </thead>
            <tbody>
              {analysis.maskPenalties.map((m) => (
                <tr key={m.mask} className={m.isActual ? 'highlight-row' : undefined}>
                  <td className="mono" style={{ whiteSpace: 'nowrap', fontWeight: m.isActual ? 700 : 400 }}>
                    #{m.mask} {m.isActual && <span className="badge badge-neutral">{t('mask.badgeUsed')}</span>}
                    {m.isOptimal && <span className="badge badge-ok" style={{ marginLeft: 3 }}>{t('mask.badgeOptimal')}</span>}
                  </td>
                  <td className="mono">{m.rule1}</td>
                  <td className="mono">{m.rule2}</td>
                  <td className="mono">{m.rule3}</td>
                  <td className="mono">{m.rule4}</td>
                  <td className="mono" style={{ fontWeight: 700 }}>{m.total}</td>
                  <td className="mono">{(m.darkRatio * 100).toFixed(1)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 8 }}>
          {t('mask.footnote')}
        </div>
      </div>
    </div>
  );
}

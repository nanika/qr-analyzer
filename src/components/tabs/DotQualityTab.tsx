import type { ModuleRole, QRAnalysisResult } from '../../core/types';
import { ROLE_COLORS } from '../MatrixCanvas';

interface DotQualityTabProps {
  analysis: QRAnalysisResult;
}

export function DotQualityTab({ analysis }: DotQualityTabProps) {
  const q = analysis.quality;
  if (!q) {
    return (
      <div className="empty-state">
        QRコードが検出されていないため品質データを計算できません。
      </div>
    );
  }

  const maxBin = Math.max(1, ...q.histogram);
  const thr = q.globalThreshold;
  const margin = analysis.samplingParams.ambiguityMargin;
  const bandStart = Math.max(0, thr - margin);
  const bandEnd = Math.min(255, thr + margin);

  return (
    <div>
      {/* Overall Grade & Dot Counts */}
      <div className="section-block">
        <div className="section-heading">
          <span>3値ドットパターン集計</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            簡易総合グレード
            <span className={`grade-chip grade-${q.overallGrade}`}>{q.overallGrade}</span>
          </span>
        </div>

        <div className="stacked-bar" style={{ marginBottom: 8 }}>
          <div
            className="bar-seg"
            style={{ width: `${q.dotCounts.blackRatio * 100}%`, background: '#0f172a' }}
            title={`黒: ${q.dotCounts.black}`}
          />
          <div
            className="bar-seg"
            style={{ width: `${q.dotCounts.ambiguousRatio * 100}%`, background: '#f59e0b' }}
            title={`不明瞭: ${q.dotCounts.ambiguous}`}
          />
          <div
            className="bar-seg"
            style={{ width: `${q.dotCounts.whiteRatio * 100}%`, background: '#e2e8f0' }}
            title={`白: ${q.dotCounts.white}`}
          />
        </div>

        <div className="kv-grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
          <div className="kv-item">
            <div className="kv-label">黒 (1)</div>
            <div className="kv-value">{q.dotCounts.black}</div>
            <div className="kv-sub">{(q.dotCounts.blackRatio * 100).toFixed(1)}% (平均輝度 {q.blackMean.toFixed(0)})</div>
          </div>
          <div className="kv-item" style={{ borderColor: q.dotCounts.ambiguous > 0 ? 'var(--warn-border)' : undefined }}>
            <div className="kv-label" style={{ color: q.dotCounts.ambiguous > 0 ? '#92400e' : undefined }}>不明瞭 (?)</div>
            <div className="kv-value" style={{ color: q.dotCounts.ambiguous > 0 ? '#b45309' : undefined }}>{q.dotCounts.ambiguous}</div>
            <div className="kv-sub">{(q.dotCounts.ambiguousRatio * 100).toFixed(2)}%</div>
          </div>
          <div className="kv-item">
            <div className="kv-label">白 (0)</div>
            <div className="kv-value">{q.dotCounts.white}</div>
            <div className="kv-sub">{(q.dotCounts.whiteRatio * 100).toFixed(1)}% (平均輝度 {q.whiteMean.toFixed(0)})</div>
          </div>
        </div>
      </div>

      {/* Luminance Histogram with Threshold + Ambiguity Band */}
      <div className="section-block">
        <h3 className="section-heading">モジュール輝度ヒストグラム (0=黒 〜 255=白)</h3>
        <div className="histogram-wrap">
          <svg viewBox="0 0 256 76" style={{ width: '100%', height: 96, display: 'block' }}>
            {/* Ambiguity band */}
            <rect
              x={bandStart}
              y={0}
              width={Math.max(1, bandEnd - bandStart)}
              height={66}
              fill="rgba(217, 119, 6, 0.22)"
            />
            {/* Bars */}
            {q.histogram.map((count, bin) => {
              if (count === 0) return null;
              const h = (count / maxBin) * 62;
              const fill =
                bin >= bandStart && bin <= bandEnd
                  ? '#d97706'
                  : bin < thr
                    ? '#1e293b'
                    : '#64748b';
              return <rect key={bin} x={bin} y={66 - h} width={1} height={h} fill={fill} />;
            })}
            {/* Global Otsu threshold line */}
            <line x1={thr} y1={0} x2={thr} y2={66} stroke="#0f4c81" strokeWidth={1.2} strokeDasharray="2 2" />
            <text x={4} y={74} fontSize={7} fill="#64748b" fontFamily="monospace">0 (黒)</text>
            <text x={Math.min(200, Math.max(40, thr - 14))} y={74} fontSize={7} fill="#0f4c81" fontFamily="monospace">
              T={Math.round(thr)}
            </text>
            <text x={224} y={74} fontSize={7} fill="#64748b" fontFamily="monospace">255 (白)</text>
          </svg>
        </div>
        <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
          橙色の帯が「不明瞭」判定マージン幅 (±{margin})。左下のスライダーで即時調整できます。
        </div>
      </div>

      {/* ISO-inspired Quality Metrics */}
      <div className="section-block">
        <h3 className="section-heading">品質診断指標 (ISO/IEC 15415 参考)</h3>
        <table className="data-table">
          <thead>
            <tr>
              <th>項目</th>
              <th>実測値</th>
              <th>評価</th>
            </tr>
          </thead>
          <tbody>
            {q.metrics.map((m) => (
              <tr key={m.key}>
                <td>
                  <div style={{ fontWeight: 500 }}>{m.label}</div>
                  <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>{m.description}</div>
                </td>
                <td className="mono" style={{ whiteSpace: 'nowrap' }}>{m.value}</td>
                <td>
                  <span className={`grade-chip grade-${m.grade}`}>{m.grade}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Role-based damage table */}
      <div className="section-block">
        <h3 className="section-heading">機能領域ごとの不明瞭・訂正セル内訳</h3>
        <table className="data-table">
          <thead>
            <tr>
              <th>領域</th>
              <th>総セル</th>
              <th>不明瞭</th>
              <th>RS/BCH訂正</th>
            </tr>
          </thead>
          <tbody>
            {(Object.keys(q.roleCounts) as ModuleRole[])
              .filter((role) => q.roleCounts[role].total > 0)
              .map((role) => {
                const rc = q.roleCounts[role];
                return (
                  <tr key={role}>
                    <td>
                      <span className="legend-item">
                        <span className="legend-swatch" style={{ background: ROLE_COLORS[role].bg }} />
                        {ROLE_COLORS[role].label}
                      </span>
                    </td>
                    <td className="mono">{rc.total}</td>
                    <td className="mono" style={{ color: rc.ambiguous > 0 ? '#b45309' : undefined, fontWeight: rc.ambiguous > 0 ? 700 : 400 }}>
                      {rc.ambiguous}
                    </td>
                    <td className="mono" style={{ color: rc.corrected > 0 ? '#dc2626' : undefined, fontWeight: rc.corrected > 0 ? 700 : 400 }}>
                      {rc.corrected}
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

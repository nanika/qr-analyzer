import { useState } from 'react';
import { Check, Copy, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { QRAnalysisResult } from '../../core/types';
import { EC_LEVEL_INFO, MASK_FORMULAS } from '../../core/qr/tables';

interface OverviewTabProps {
  analysis: QRAnalysisResult;
}

export function OverviewTab({ analysis }: OverviewTabProps) {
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
            格納データ {payload ? `— ${payload.schemaLabel}` : ''}
          </span>
          {text && (
            <button type="button" className="btn btn-sm" onClick={handleCopy}>
              {copied ? <Check size={12} /> : <Copy size={12} />}
              {copied ? 'コピー済' : 'コピー'}
            </button>
          )}
        </div>
        {text ? (
          <div className="decoded-box">{text}</div>
        ) : (
          <div className="decoded-box" style={{ color: 'var(--text-muted)' }}>
            {analysis.stage === 'failed-detection'
              ? 'QRコードを検出できなかったためデータはありません。'
              : '復号未完了のため確定文字列を表示できません（ドット品質・構造タブで部分解析を確認できます）。'}
          </div>
        )}
      </div>

      {/* Parsed Schema Fields */}
      {payload && payload.fields.length > 0 && (
        <div className="section-block">
          <h3 className="section-heading">構造化フィールド展開</h3>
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
              セキュリティ・文字検査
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
                  <th>位置</th>
                  <th>コード</th>
                  <th>種別</th>
                  <th>説明</th>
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
        <h3 className="section-heading">基本メタデータ (ISO/IEC 18004)</h3>
        <div className="kv-grid">
          <div className="kv-item">
            <div className="kv-label">シンボル種別 / バージョン</div>
            <div className="kv-value">
              {analysis.version ? `Model 2 · V${analysis.version}` : '未確定'}
            </div>
            <div className="kv-sub">
              {analysis.dimension > 0
                ? `${analysis.dimension} × ${analysis.dimension} モジュール (${analysis.dimension * analysis.dimension} ドット)`
                : '-'}
            </div>
          </div>

          <div className="kv-item">
            <div className="kv-label">誤り訂正レベル</div>
            <div className="kv-value">{ecInfo ? ecInfo.label : '未確定'}</div>
            <div className="kv-sub">
              {ecInfo
                ? `復元目安 ${ecInfo.approxRecovery} · 訂正 ${analysis.totalCorrectedCodewords}/${analysis.totalErrorCapacity} CW`
                : '-'}
            </div>
          </div>

          <div className="kv-item">
            <div className="kv-label">マスクパターン</div>
            <div className="kv-value">
              {analysis.maskPattern !== undefined ? `Pattern #${analysis.maskPattern}` : '未確定'}
            </div>
            <div className="kv-sub mono" style={{ fontSize: 10 }}>
              {analysis.maskPattern !== undefined ? MASK_FORMULAS[analysis.maskPattern] : '-'}
            </div>
          </div>

          <div className="kv-item">
            <div className="kv-label">容量利用率</div>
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
              <div className="kv-label">Format Info BCH(15,5)</div>
              <div className="kv-value">
                {fmt.valid ? '正常' : '破損'} {fmt.copiesMatch ? '(A=B一致)' : '(A≠B修復済)'}
              </div>
              <div className="kv-sub mono" style={{ fontSize: 10 }}>
                A:{fmt.rawBinaryA} (d={fmt.hammingDistanceA})
                <br />
                B:{fmt.rawBinaryB} (d={fmt.hammingDistanceB})
              </div>
            </div>
          )}

          <div className="kv-item">
            <div className="kv-label">Version Info BCH(18,6)</div>
            <div className="kv-value">
              {ver?.applicable
                ? `${ver.valid ? '正常' : '破損'} (V${ver.version})`
                : '対象外 (V1–V6)'}
            </div>
            <div className="kv-sub mono" style={{ fontSize: 10 }}>
              {ver?.applicable
                ? `A/B一致: ${ver.copiesMatch ? 'はい' : 'いいえ'} (dA=${ver.hammingDistanceA}, dB=${ver.hammingDistanceB})`
                : 'Version 7 以上で付与されます'}
            </div>
          </div>

          <div className="kv-item">
            <div className="kv-label">検出方式 / 補正フラグ</div>
            <div className="kv-value" style={{ fontSize: 12 }}>
              {analysis.detection?.method === 'jsqr-fallback'
                ? '高精度角点ロック'
                : analysis.detection?.method === 'custom-finder'
                  ? 'Finder 1:1:3:1:1 検出'
                  : '合成マトリクス'}
            </div>
            <div className="kv-sub">
              反転: {analysis.detection?.inverted ? 'はい' : 'いいえ'} / ミラー:{' '}
              {analysis.detection?.mirrored ? 'はい' : 'いいえ'}
            </div>
          </div>

          <div className="kv-item">
            <div className="kv-label">推定モジュール幅 / 解析時間</div>
            <div className="kv-value">
              {analysis.detection
                ? `${analysis.detection.estimatedModuleSizePx.toFixed(1)} px`
                : '-'}
            </div>
            <div className="kv-sub">
              元画像 {analysis.imageWidth}×{analysis.imageHeight} · {analysis.elapsedMs.toFixed(1)} ms
            </div>
          </div>
        </div>
      </div>

      {/* Warnings */}
      {analysis.warnings.length > 0 && (
        <div className="section-block">
          <h3 className="section-heading">解析メッセージ</h3>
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

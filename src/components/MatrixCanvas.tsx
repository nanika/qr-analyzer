import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Grid, RotateCcw, ZoomIn, ZoomOut } from 'lucide-react';
import type { ModuleRole, ModuleSample, QRAnalysisResult } from '../core/types';

import { ROLE_COLORS } from './roleColors';

export type ViewLayer =
  | 'dots'
  | 'roles'
  | 'diff'
  | 'confidence'
  | 'unmasked'
  | 'mask'
  | 'rectified'
  | 'original';

const LAYER_OPTIONS: Array<{ id: ViewLayer; labelKey: `matrix.layers.${ViewLayer}` }> = [
  { id: 'dots', labelKey: 'matrix.layers.dots' },
  { id: 'roles', labelKey: 'matrix.layers.roles' },
  { id: 'diff', labelKey: 'matrix.layers.diff' },
  { id: 'confidence', labelKey: 'matrix.layers.confidence' },
  { id: 'unmasked', labelKey: 'matrix.layers.unmasked' },
  { id: 'mask', labelKey: 'matrix.layers.mask' },
  { id: 'rectified', labelKey: 'matrix.layers.rectified' },
  { id: 'original', labelKey: 'matrix.layers.original' },
];

interface MatrixCanvasProps {
  analysis: QRAnalysisResult;
  layer: ViewLayer;
  onLayerChange: (layer: ViewLayer) => void;
  selectedCodewordIndex: number | null;
  onSelectCodeword: (idx: number | null) => void;
  erasedCodewordSet?: Set<number>;
}

function confidenceColor(conf: number): string {
  // Low confidence = crimson/amber, high confidence = crisp emerald
  if (conf < 0.35) return '#dc2626';
  if (conf < 0.6) return '#f59e0b';
  if (conf < 0.82) return '#84cc16';
  return '#059669';
}

export function MatrixCanvas({
  analysis,
  layer,
  onLayerChange,
  selectedCodewordIndex,
  onSelectCodeword,
  erasedCodewordSet,
}: MatrixCanvasProps) {
  const { t } = useTranslation();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [viewState, setViewState] = useState<{
    analysisId: string;
    zoom: number;
    pan: { x: number; y: number };
  }>({ analysisId: analysis.id, zoom: 1, pan: { x: 0, y: 0 } });
  const zoom = viewState.analysisId === analysis.id ? viewState.zoom : 1;
  const pan = viewState.analysisId === analysis.id ? viewState.pan : { x: 0, y: 0 };

  const setZoom = (next: number | ((prev: number) => number)) => {
    setViewState((prev) => {
      const curZoom = prev.analysisId === analysis.id ? prev.zoom : 1;
      const curPan = prev.analysisId === analysis.id ? prev.pan : { x: 0, y: 0 };
      const resolved = typeof next === 'function' ? next(curZoom) : next;
      return { analysisId: analysis.id, zoom: resolved, pan: curPan };
    });
  };

  const setPan = (next: { x: number; y: number }) => {
    setViewState((prev) => ({
      analysisId: analysis.id,
      zoom: prev.analysisId === analysis.id ? prev.zoom : 1,
      pan: next,
    }));
  };

  const [dragging, setDragging] = useState(false);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const [showGrid, setShowGrid] = useState(true);
  const [hoverState, setHoverState] = useState<{ analysisId: string; cell: ModuleSample | null }>({
    analysisId: analysis.id,
    cell: null,
  });
  const hoverCell = hoverState.analysisId === analysis.id ? hoverState.cell : null;
  const setHoverCell = (cell: ModuleSample | null) => {
    setHoverState({ analysisId: analysis.id, cell });
  };

  const [origEntry, setOrigEntry] = useState<{ url: string; img: HTMLImageElement } | null>(null);
  const [rectEntry, setRectEntry] = useState<{ url: string; img: HTMLImageElement } | null>(null);
  const loadedOrig =
    analysis.originalImageUrl && origEntry?.url === analysis.originalImageUrl ? origEntry.img : null;
  const loadedRect =
    analysis.rectifiedImageUrl && rectEntry?.url === analysis.rectifiedImageUrl ? rectEntry.img : null;

  useEffect(() => {
    const url = analysis.originalImageUrl;
    if (!url) return;
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (!cancelled) setOrigEntry({ url, img });
    };
    img.src = url;
    return () => {
      cancelled = true;
    };
  }, [analysis.originalImageUrl]);

  useEffect(() => {
    const url = analysis.rectifiedImageUrl;
    if (!url) return;
    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (!cancelled) setRectEntry({ url, img });
    };
    img.src = url;
    return () => {
      cancelled = true;
    };
  }, [analysis.rectifiedImageUrl]);

  const effectiveLayer: ViewLayer =
    analysis.dimension === 0 ? 'original' : layer;

  const baseSize = 364;
  const marginModules = analysis.rectifiedMarginModules || 2;
  const totalMod = analysis.dimension + marginModules * 2;
  const cellPx = analysis.dimension > 0 ? baseSize / totalMod : 1;

  const activeCellsSet = useMemo(() => {
    const s = new Set<string>();
    const targetCw = hoverCell?.interleavedCodewordIndex ?? selectedCodewordIndex;
    if (targetCw !== null && targetCw !== undefined) {
      const cw = analysis.codewords[targetCw];
      if (cw) {
        for (const c of cw.cells) s.add(`${c.row}:${c.col}`);
      }
    }
    return s;
  }, [hoverCell, selectedCodewordIndex, analysis.codewords]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = baseSize * dpr;
    canvas.height = baseSize * dpr;
    canvas.style.width = `${baseSize}px`;
    canvas.style.height = `${baseSize}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, baseSize, baseSize);

    // Original photo with detected quad & finder markers
    if (effectiveLayer === 'original') {
      if (loadedOrig) {
        const scale = Math.min(baseSize / loadedOrig.width, baseSize / loadedOrig.height);
        const w = loadedOrig.width * scale;
        const h = loadedOrig.height * scale;
        const ox = (baseSize - w) / 2;
        const oy = (baseSize - h) / 2;
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(0, 0, baseSize, baseSize);
        ctx.drawImage(loadedOrig, ox, oy, w, h);

        if (analysis.detection) {
          const d = analysis.detection;
          const mapPt = (p: { x: number; y: number }) => ({ x: ox + p.x * scale, y: oy + p.y * scale });
          const tl = mapPt(d.topLeft);
          const tr = mapPt(d.topRight);
          const br = mapPt(d.bottomRight);
          const bl = mapPt(d.bottomLeft);

          ctx.strokeStyle = '#059669';
          ctx.lineWidth = 2.5;
          ctx.beginPath();
          ctx.moveTo(tl.x, tl.y);
          ctx.lineTo(tr.x, tr.y);
          ctx.lineTo(br.x, br.y);
          ctx.lineTo(bl.x, bl.y);
          ctx.closePath();
          ctx.stroke();

          for (const [label, pt, color] of [
            ['TL', d.finderTopLeft, '#0f4c81'],
            ['TR', d.finderTopRight, '#0284c7'],
            ['BL', d.finderBottomLeft, '#0d9488'],
          ] as const) {
            const p = mapPt(pt);
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#fff';
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.fillStyle = '#fff';
            ctx.font = 'bold 8px monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, p.x, p.y + 0.5);
          }

          if (d.alignmentHint) {
            const ap = mapPt(d.alignmentHint);
            ctx.strokeStyle = '#d97706';
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(ap.x, ap.y, 6, 0, Math.PI * 2);
            ctx.stroke();
          }
        }
      } else {
        ctx.fillStyle = '#6b7280';
        ctx.font = '13px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(t('matrix.noOriginalImage'), baseSize / 2, baseSize / 2);
      }
      return;
    }

    // Background for module layers
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, baseSize, baseSize);

    if (effectiveLayer === 'rectified' && loadedRect) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(loadedRect, 0, 0, baseSize, baseSize);
    }

    const dim = analysis.dimension;
    for (let r = 0; r < dim; r++) {
      for (let c = 0; c < dim; c++) {
        const m = analysis.modules[r][c];
        const x = (c + marginModules) * cellPx;
        const y = (r + marginModules) * cellPx;

        if (effectiveLayer === 'dots') {
          if (m.dotClass === 'ambiguous') {
            ctx.fillStyle = m.observedBit === 1 ? '#b45309' : '#fde68a';
            ctx.fillRect(x, y, cellPx, cellPx);
            // Diagonal crosshatch to make ambiguous modules unmistakable
            ctx.strokeStyle = m.observedBit === 1 ? '#fde68a' : '#b45309';
            ctx.lineWidth = Math.max(0.8, cellPx * 0.12);
            ctx.beginPath();
            ctx.moveTo(x + cellPx * 0.15, y + cellPx * 0.85);
            ctx.lineTo(x + cellPx * 0.85, y + cellPx * 0.15);
            ctx.stroke();
          } else {
            ctx.fillStyle = m.dotClass === 'black' ? '#0f172a' : '#f8fafc';
            ctx.fillRect(x, y, cellPx, cellPx);
          }
        } else if (effectiveLayer === 'roles') {
          const role = m.role ?? 'data';
          const color = ROLE_COLORS[role].bg;
          ctx.fillStyle = color;
          ctx.globalAlpha = m.observedBit === 1 ? 0.92 : 0.28;
          ctx.fillRect(x, y, cellPx, cellPx);
          ctx.globalAlpha = 1;
        } else if (effectiveLayer === 'diff') {
          if (m.wasCorrected) {
            ctx.fillStyle = '#dc2626';
            ctx.fillRect(x, y, cellPx, cellPx);
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = Math.max(1, cellPx * 0.14);
            ctx.beginPath();
            ctx.moveTo(x + cellPx * 0.2, y + cellPx * 0.2);
            ctx.lineTo(x + cellPx * 0.8, y + cellPx * 0.8);
            ctx.moveTo(x + cellPx * 0.8, y + cellPx * 0.2);
            ctx.lineTo(x + cellPx * 0.2, y + cellPx * 0.8);
            ctx.stroke();
          } else if (m.dotClass === 'ambiguous') {
            ctx.fillStyle = m.observedBit === 1 ? '#64748b' : '#fef3c7';
            ctx.fillRect(x, y, cellPx, cellPx);
          } else {
            ctx.fillStyle = m.observedBit === 1 ? '#334155' : '#f1f5f9';
            ctx.fillRect(x, y, cellPx, cellPx);
          }
        } else if (effectiveLayer === 'confidence') {
          ctx.fillStyle = confidenceColor(m.confidence);
          ctx.fillRect(x, y, cellPx, cellPx);
        } else if (effectiveLayer === 'unmasked') {
          const isData = m.role === 'data' || m.role === 'ec' || m.role === 'remainder';
          const bit = isData ? (m.unmaskedBit ?? m.observedBit) : m.observedBit;
          ctx.fillStyle = isData
            ? bit === 1 ? '#0f172a' : '#ffffff'
            : bit === 1 ? '#94a3b8' : '#f1f5f9';
          ctx.fillRect(x, y, cellPx, cellPx);
        } else if (effectiveLayer === 'mask') {
          const isData = m.role === 'data' || m.role === 'ec' || m.role === 'remainder';
          if (isData) {
            ctx.fillStyle = m.maskBit === 1 ? '#0f4c81' : '#f0f7ff';
          } else {
            ctx.fillStyle = '#e5e7eb';
          }
          ctx.fillRect(x, y, cellPx, cellPx);
        }

        // Optional erasure simulation highlight
        if (
          erasedCodewordSet &&
          m.interleavedCodewordIndex !== undefined &&
          erasedCodewordSet.has(m.interleavedCodewordIndex)
        ) {
          ctx.strokeStyle = '#9333ea';
          ctx.lineWidth = Math.max(1, cellPx * 0.14);
          ctx.strokeRect(x + 0.5, y + 0.5, cellPx - 1, cellPx - 1);
        }

        // Highlight all 8 modules of active/hovered codeword
        if (activeCellsSet.has(`${r}:${c}`)) {
          ctx.fillStyle = 'rgba(15, 76, 129, 0.28)';
          ctx.fillRect(x, y, cellPx, cellPx);
          ctx.strokeStyle = '#0f4c81';
          ctx.lineWidth = Math.max(1.2, cellPx * 0.12);
          ctx.strokeRect(x + 0.6, y + 0.6, cellPx - 1.2, cellPx - 1.2);
        }
      }
    }

    // Crisp hairline module grid
    if (showGrid && cellPx >= 5) {
      ctx.strokeStyle = effectiveLayer === 'confidence' ? 'rgba(255,255,255,0.22)' : 'rgba(15,23,42,0.12)';
      ctx.lineWidth = 0.5;
      for (let i = 0; i <= dim; i++) {
        const p = (i + marginModules) * cellPx;
        ctx.beginPath();
        ctx.moveTo(p, marginModules * cellPx);
        ctx.lineTo(p, (dim + marginModules) * cellPx);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(marginModules * cellPx, p);
        ctx.lineTo((dim + marginModules) * cellPx, p);
        ctx.stroke();
      }
    }

    // Quiet zone boundary outline
    ctx.strokeStyle = 'rgba(15, 76, 129, 0.35)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(marginModules * cellPx, marginModules * cellPx, dim * cellPx, dim * cellPx);
    ctx.setLineDash([]);

    // Active hover single cell ring
    if (hoverCell) {
      const hx = (hoverCell.col + marginModules) * cellPx;
      const hy = (hoverCell.row + marginModules) * cellPx;
      ctx.strokeStyle = '#f59e0b';
      ctx.lineWidth = 2;
      ctx.strokeRect(hx, hy, cellPx, cellPx);
    }
  }, [
    analysis,
    effectiveLayer,
    showGrid,
    hoverCell,
    loadedOrig,
    loadedRect,
    activeCellsSet,
    erasedCodewordSet,
    cellPx,
    marginModules,
    t,
  ]);

  const getCellFromPointer = (clientX: number, clientY: number): ModuleSample | null => {
    if (analysis.dimension === 0 || effectiveLayer === 'original') return null;
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = (clientX - rect.left) / (rect.width / baseSize);
    const y = (clientY - rect.top) / (rect.height / baseSize);
    const col = Math.floor(x / cellPx - marginModules);
    const row = Math.floor(y / cellPx - marginModules);
    if (row >= 0 && row < analysis.dimension && col >= 0 && col < analysis.dimension) {
      return analysis.modules[row][col];
    }
    return null;
  };

  const handleExportPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `qr-${effectiveLayer}-${analysis.version ? `v${analysis.version}` : 'img'}.png`;
    a.click();
  };

  return (
    <section className="panel" aria-label={t('matrix.viewerAria')}>
      <div className="panel-header">
        <div className="panel-title">
          {t('matrix.title')}
          {analysis.dimension > 0 && (
            <span className="badge badge-neutral mono">
              {analysis.dimension}×{analysis.dimension}
              {analysis.version ? ` (V${analysis.version})` : ''}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            className={`btn btn-sm ${showGrid ? 'btn-active' : ''}`}
            onClick={() => setShowGrid((g) => !g)}
            disabled={analysis.dimension === 0 || effectiveLayer === 'original'}
            title={t('matrix.gridTitle')}
          >
            <Grid size={13} />
            {t('matrix.grid')}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={handleExportPng}
            title={t('matrix.savePngTitle')}
          >
            <Download size={13} />
            {t('matrix.savePng')}
          </button>
        </div>
      </div>

      <div className="layer-bar" role="tablist" aria-label={t('matrix.layersAria')}>
        {LAYER_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            className={`layer-btn ${effectiveLayer === opt.id ? 'active' : ''}`}
            onClick={() => onLayerChange(opt.id)}
            disabled={opt.id !== 'original' && analysis.dimension === 0}
          >
            {t(opt.labelKey)}
          </button>
        ))}
      </div>

      <div
        ref={stageRef}
        className={`canvas-stage ${dragging ? 'dragging' : ''}`}
        onWheel={(e) => {
          e.preventDefault();
          const delta = e.deltaY > 0 ? -0.18 : 0.18;
          setZoom((z) => Math.max(0.6, Math.min(5, Number((z + delta).toFixed(2)))));
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          setDragging(true);
          dragStartRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
        }}
        onPointerMove={(e) => {
          const cell = getCellFromPointer(e.clientX, e.clientY);
          setHoverCell(cell);
          if (dragging && dragStartRef.current) {
            setPan({
              x: dragStartRef.current.panX + (e.clientX - dragStartRef.current.x),
              y: dragStartRef.current.panY + (e.clientY - dragStartRef.current.y),
            });
          }
        }}
        onPointerUp={(e) => {
          const moved = dragStartRef.current
            ? Math.hypot(e.clientX - dragStartRef.current.x, e.clientY - dragStartRef.current.y)
            : 0;
          setDragging(false);
          dragStartRef.current = null;
          if (moved < 5) {
            const cell = getCellFromPointer(e.clientX, e.clientY);
            if (cell?.interleavedCodewordIndex !== undefined) {
              onSelectCodeword(
                selectedCodewordIndex === cell.interleavedCodewordIndex
                  ? null
                  : cell.interleavedCodewordIndex
              );
            } else {
              onSelectCodeword(null);
            }
          }
        }}
        onPointerLeave={() => {
          setDragging(false);
          dragStartRef.current = null;
          setHoverCell(null);
        }}
      >
        <div
          style={{
            transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            transformOrigin: 'center center',
            transition: dragging ? 'none' : 'transform 0.08s ease-out',
            boxShadow: '0 4px 18px rgba(15, 23, 42, 0.08)',
            borderRadius: 4,
            overflow: 'hidden',
          }}
        >
          <canvas ref={canvasRef} />
        </div>

        <div className="canvas-controls">
          <button
            type="button"
            className="btn btn-sm btn-icon"
            onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.3).toFixed(2))))}
            aria-label={t('matrix.zoomOut')}
          >
            <ZoomOut size={14} />
          </button>
          <span className="mono" style={{ fontSize: 11, alignSelf: 'center', padding: '0 4px' }}>
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            className="btn btn-sm btn-icon"
            onClick={() => setZoom((z) => Math.min(5, Number((z + 0.3).toFixed(2))))}
            aria-label={t('matrix.zoomIn')}
          >
            <ZoomIn size={14} />
          </button>
          <button
            type="button"
            className="btn btn-sm btn-icon"
            onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}
            aria-label={t('matrix.zoomReset')}
          >
            <RotateCcw size={13} />
          </button>
        </div>
      </div>

      {/* Contextual Legend */}
      <div className="canvas-legend">
        {effectiveLayer === 'dots' && (
          <>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#0f172a' }} />
              {t('matrix.legend.black')}
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#f8fafc' }} />
              {t('matrix.legend.white')}
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#fde68a', borderColor: '#b45309' }} />
              {t('matrix.legend.ambiguousHatched')}
            </span>
          </>
        )}
        {effectiveLayer === 'roles' &&
          (['finder', 'separator', 'timing', 'alignment', 'format', 'version', 'data', 'ec', 'remainder'] as ModuleRole[]).map((role) => (
            <span key={role} className="legend-item">
              <span className="legend-swatch" style={{ background: ROLE_COLORS[role].bg }} />
              {ROLE_COLORS[role].label}
            </span>
          ))}
        {effectiveLayer === 'diff' && (
          <>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#dc2626' }} />
              {t('matrix.legend.repairedCells', { count: analysis.totalCorrectedBits })}
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#fef3c7' }} />
              {t('matrix.legend.ambiguousCells')}
            </span>
          </>
        )}
        {effectiveLayer === 'confidence' && (
          <>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#dc2626' }} />
              {t('matrix.legend.confLow')}
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#f59e0b' }} />
              {t('matrix.legend.confWarn')}
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#84cc16' }} />
              {t('matrix.legend.confGood')}
            </span>
            <span className="legend-item">
              <span className="legend-swatch" style={{ background: '#059669' }} />
              {t('matrix.legend.confHigh')}
            </span>
          </>
        )}
        {(effectiveLayer === 'unmasked' || effectiveLayer === 'mask') && (
          <span>
            {effectiveLayer === 'mask'
              ? t('matrix.legend.appliedMask', { mask: analysis.maskPattern ?? '?' })
              : t('matrix.legend.unmaskedNote')}
          </span>
        )}
        {effectiveLayer === 'original' && (
          <span>{t('matrix.legend.originalNote')}</span>
        )}
        {effectiveLayer === 'rectified' && (
          <span>{t('matrix.legend.rectifiedNote', { margin: marginModules })}</span>
        )}
      </div>

      {/* Live hovered cell readout */}
      <div className="cell-readout">
        {hoverCell ? (
          <>
            <span className="readout-kv">
              <span className="readout-k">{t('matrix.readout.coord')}</span>
              <span className="readout-v">({hoverCell.row}, {hoverCell.col})</span>
            </span>
            <span className="readout-kv">
              <span className="readout-k">{t('matrix.readout.class')}</span>
              <span className="readout-v">
                {hoverCell.dotClass === 'ambiguous'
                  ? t('matrix.readout.ambiguous')
                  : hoverCell.dotClass === 'black'
                    ? t('matrix.readout.blackBit')
                    : t('matrix.readout.whiteBit')}
              </span>
            </span>
            <span className="readout-kv">
              <span className="readout-k">{t('matrix.readout.luminance')}</span>
              <span className="readout-v">{hoverCell.luminance.toFixed(0)}</span>
            </span>
            <span className="readout-kv">
              <span className="readout-k">σ</span>
              <span className="readout-v">{hoverCell.stdDev.toFixed(1)}</span>
            </span>
            <span className="readout-kv">
              <span className="readout-k">{t('matrix.readout.confidence')}</span>
              <span className="readout-v">{(hoverCell.confidence * 100).toFixed(0)}%</span>
            </span>
            {hoverCell.role && (
              <span className="readout-kv">
                <span className="readout-k">{t('matrix.readout.role')}</span>
                <span className="readout-v">{ROLE_COLORS[hoverCell.role].label}</span>
              </span>
            )}
            {hoverCell.interleavedCodewordIndex !== undefined && (
              <span className="readout-kv">
                <span className="readout-k">CW</span>
                <span className="readout-v">
                  #{hoverCell.interleavedCodewordIndex} (B{hoverCell.blockIndex}:{hoverCell.blockCodewordIndex})
                </span>
              </span>
            )}
            {hoverCell.wasCorrected && (
              <span className="badge badge-err">
                {t('matrix.readout.corrected', {
                  from: hoverCell.observedBit,
                  to: hoverCell.correctedBit ?? '?',
                })}
              </span>
            )}
          </>
        ) : (
          <span style={{ color: 'var(--text-muted)' }}>
            {t('matrix.readout.hint')}
          </span>
        )}
      </div>
    </section>
  );
}

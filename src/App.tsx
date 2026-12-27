import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Binary,
  Camera,
  CheckCircle2,
  Crop,
  Download,
  FileCode2,
  Grid3X3,
  Info,
  QrCode,
  ShieldAlert,
  Upload,
  XCircle,
} from 'lucide-react';
import {
  analyzeImageData,
  reclassifyAnalysis,
  runErasureSimulation,
} from './core/analyze';
import { SAMPLE_PRESETS, generateSampleImage, type SamplePreset } from './core/samples';
import {
  DEFAULT_SAMPLING_PARAMS,
  type QRAnalysisResult,
  type SamplingParams,
} from './core/types';
import { CameraModal } from './components/CameraModal';
import { ImageCropModal, type CropRect } from './components/ImageCropModal';
import { MatrixCanvas, type ViewLayer } from './components/MatrixCanvas';
import { OverviewTab } from './components/tabs/OverviewTab';
import { DotQualityTab } from './components/tabs/DotQualityTab';
import { SegmentsTab } from './components/tabs/SegmentsTab';
import { RSTab } from './components/tabs/RSTab';
import { MaskTab } from './components/tabs/MaskTab';
import { RawHexTab } from './components/tabs/RawHexTab';

type InspectorTab = 'overview' | 'quality' | 'segments' | 'rs' | 'mask' | 'raw';

const TABS: Array<{ id: InspectorTab; label: string; icon: typeof Info }> = [
  { id: 'overview', label: '概要', icon: Info },
  { id: 'quality', label: 'ドット品質', icon: Activity },
  { id: 'segments', label: 'データ構造', icon: FileCode2 },
  { id: 'rs', label: '誤り訂正 (RS)', icon: ShieldAlert },
  { id: 'mask', label: 'マスク比較', icon: Grid3X3 },
  { id: 'raw', label: 'Raw Hex', icon: Binary },
];

export default function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastImageRef = useRef<{
    imageData: ImageData;
    dataUrl: string;
    name: string;
    sourceType: QRAnalysisResult['sourceType'];
  } | null>(null);

  const [analysis, setAnalysis] = useState<QRAnalysisResult | null>(null);
  const [candidates, setCandidates] = useState<Array<{ id: number; label: string }>>([]);
  const [candidateIdx, setCandidateIdx] = useState(0);
  const [activePresetId, setActivePresetId] = useState<string>('logo-damage');
  const [params, setParams] = useState<SamplingParams>(DEFAULT_SAMPLING_PARAMS);
  const [layer, setLayer] = useState<ViewLayer>('dots');
  const [activeTab, setActiveTab] = useState<InspectorTab>('overview');
  const [selectedCodewordIndex, setSelectedCodewordIndex] = useState<number | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [erasureEnabled, setErasureEnabled] = useState(false);
  const [erasureThreshold, setErasureThreshold] = useState(1);

  type CropSourceType = 'upload' | 'drop' | 'paste';
  const [pendingCrop, setPendingCrop] = useState<{
    objectUrl: string;
    name: string;
    sourceType: CropSourceType;
    initialCrop?: CropRect;
    isRecrop: boolean;
  } | null>(null);
  const [lastSourceImage, setLastSourceImage] = useState<{
    objectUrl: string;
    name: string;
    sourceType: CropSourceType;
    crop: CropRect;
  } | null>(null);

  const objectUrlsRef = useRef<{ pending: string | null; last: string | null }>({
    pending: null,
    last: null,
  });

  useEffect(() => {
    objectUrlsRef.current = {
      pending: pendingCrop?.objectUrl ?? null,
      last: lastSourceImage?.objectUrl ?? null,
    };
  }, [pendingCrop, lastSourceImage]);

  useEffect(() => {
    return () => {
      const urls = new Set(
        [objectUrlsRef.current.pending, objectUrlsRef.current.last].filter((u): u is string => !!u)
      );
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  const clearLastSourceImage = useCallback(() => {
    setLastSourceImage((prev) => {
      if (prev && prev.objectUrl !== objectUrlsRef.current.pending) {
        URL.revokeObjectURL(prev.objectUrl);
      }
      return null;
    });
  }, []);

  const runAnalysis = useCallback(
    (
      imageData: ImageData,
      dataUrl: string,
      name: string,
      sourceType: QRAnalysisResult['sourceType'],
      targetParams: SamplingParams,
      cIdx = 0
    ) => {
      lastImageRef.current = { imageData, dataUrl, name, sourceType };
      const { result, candidates: cands } = analyzeImageData(
        imageData,
        name,
        sourceType,
        dataUrl,
        targetParams,
        cIdx
      );
      setAnalysis(result);
      setCandidates(cands);
      setCandidateIdx(cIdx);
      setSelectedCodewordIndex(null);
      if (result.dimension === 0) setLayer('original');
    },
    []
  );

  const loadSample = useCallback(
    (preset: SamplePreset) => {
      clearLastSourceImage();
      setActivePresetId(preset.id);
      const { imageData, dataUrl } = generateSampleImage(preset);
      runAnalysis(imageData, dataUrl, `サンプル: ${preset.label}`, 'sample', params, 0);
      setLayer('dots');
    },
    [clearLastSourceImage, params, runAnalysis]
  );

  // Load initial demonstration sample on mount
  useEffect(() => {
    const initial = SAMPLE_PRESETS.find((p) => p.id === 'logo-damage') ?? SAMPLE_PRESETS[0];
    const { imageData, dataUrl } = generateSampleImage(initial);
    runAnalysis(imageData, dataUrl, `サンプル: ${initial.label}`, 'sample', DEFAULT_SAMPLING_PARAMS, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadImageFile = useCallback(
    (file: File, sourceType: CropSourceType = 'upload') => {
      if (!file.type.startsWith('image/')) return;
      const objectUrl = URL.createObjectURL(file);
      setPendingCrop((prev) => {
        if (prev && !prev.isRecrop) {
          URL.revokeObjectURL(prev.objectUrl);
        }
        return {
          objectUrl,
          name: file.name || 'image.png',
          sourceType,
          isRecrop: false,
        };
      });
    },
    []
  );

  const handleCloseCropModal = useCallback(() => {
    setPendingCrop((prev) => {
      if (prev && !prev.isRecrop) {
        URL.revokeObjectURL(prev.objectUrl);
      }
      return null;
    });
  }, []);

  const handleConfirmCrop = useCallback(
    (imageData: ImageData, dataUrl: string, crop: CropRect) => {
      if (!pendingCrop) return;
      const { objectUrl, name, sourceType, isRecrop } = pendingCrop;
      setPendingCrop(null);
      setLastSourceImage((prev) => {
        if (!isRecrop && prev && prev.objectUrl !== objectUrl) {
          URL.revokeObjectURL(prev.objectUrl);
        }
        return { objectUrl, name, sourceType, crop };
      });
      setActivePresetId('');
      runAnalysis(imageData, dataUrl, name, sourceType, params, 0);
    },
    [params, pendingCrop, runAnalysis]
  );

  const handleReopenCrop = useCallback(() => {
    if (!lastSourceImage) return;
    setPendingCrop({
      objectUrl: lastSourceImage.objectUrl,
      name: lastSourceImage.name,
      sourceType: lastSourceImage.sourceType,
      initialCrop: lastSourceImage.crop,
      isRecrop: true,
    });
  }, [lastSourceImage]);

  // Clipboard paste support (Ctrl+V / Cmd+V)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      if (cameraOpen) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            loadImageFile(file, 'paste');
            break;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [cameraOpen, loadImageFile]);

  // Real-time threshold adjustment using cached raw samples
  const updateParam = <K extends keyof SamplingParams>(key: K, value: SamplingParams[K]) => {
    const next = { ...params, [key]: value };
    setParams(next);
    if (analysis && analysis._rawSamples) {
      setAnalysis(reclassifyAnalysis(analysis, next));
    }
  };

  // Erasure simulation result
  const erasureResult = useMemo(() => {
    if (!analysis || analysis.rsBlocks.length === 0) return null;
    return runErasureSimulation(analysis, erasureThreshold);
  }, [analysis, erasureThreshold]);

  const erasedCodewordSet = useMemo(() => {
    if (!erasureEnabled || !erasureResult || !analysis) return undefined;
    const s = new Set<number>();
    for (const cw of analysis.codewords) {
      if (cw.ambiguousBits >= erasureThreshold) s.add(cw.interleavedIndex);
    }
    return s;
  }, [erasureEnabled, erasureResult, analysis, erasureThreshold]);

  const handleExportJson = () => {
    if (!analysis) return;
    const exportObj = { ...analysis };
    delete exportObj._rawSamples;
    delete (exportObj as Partial<QRAnalysisResult>).originalImageUrl;
    delete (exportObj as Partial<QRAnalysisResult>).rectifiedImageUrl;
    const blob = new Blob([JSON.stringify(exportObj, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `qr-analysis-${analysis.version ? `v${analysis.version}` : 'report'}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const statusTone =
    !analysis
      ? ''
      : analysis.stage === 'decoded'
        ? analysis.totalCorrectedCodewords > 0
          ? 'warn'
          : 'ok'
        : 'err';

  return (
    <div
      className="app-shell"
      onDragOver={(e) => {
        e.preventDefault();
        setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setDragActive(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragActive(false);
        const file = e.dataTransfer.files?.[0];
        if (file) loadImageFile(file, 'drop');
      }}
    >
      {/* Hidden File Input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) loadImageFile(f, 'upload');
          e.target.value = '';
        }}
      />

      {/* Header */}
      <header className="app-header">
        <div className="header-inner">
          <div className="brand">
            <div className="brand-mark">
              <QrCode size={18} />
            </div>
            <div>
              <h1 className="brand-title">QR Deep Inspector</h1>
              <span className="brand-sub">ドット3値解析 · ISO/IEC 18004 構造分解 · RS誤り訂正可視化</span>
            </div>
          </div>

          <div className="header-actions">
            <button
              id="btn-camera"
              type="button"
              className="btn btn-primary"
              onClick={() => setCameraOpen(true)}
            >
              <Camera size={14} />
              カメラ撮影
            </button>
            <button
              id="btn-upload"
              type="button"
              className="btn"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={14} />
              画像を選択
            </button>
            {lastSourceImage && (
              <button
                id="btn-recrop"
                type="button"
                className="btn"
                onClick={handleReopenCrop}
              >
                <Crop size={14} />
                範囲を再調整
              </button>
            )}
            <button
              id="btn-export-json"
              type="button"
              className="btn"
              onClick={handleExportJson}
              disabled={!analysis}
            >
              <Download size={14} />
              JSON出力
            </button>
          </div>
        </div>
      </header>

      {/* Built-in Sample Presets */}
      <div className="sample-strip" aria-label="テスト用サンプル画像">
        <span className="sample-strip-label">サンプル:</span>
        {SAMPLE_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className={`sample-chip ${activePresetId === preset.id ? 'active' : ''}`}
            onClick={() => loadSample(preset)}
            title={preset.description}
          >
            {preset.label}
          </button>
        ))}
      </div>

      {/* Multi-QR Candidate Selector */}
      {candidates.length > 1 && lastImageRef.current && (
        <div className="sample-strip" style={{ paddingTop: 6 }}>
          <span className="sample-strip-label">検出シンボル:</span>
          {candidates.map((c, idx) => (
            <button
              key={c.id}
              type="button"
              className={`sample-chip ${candidateIdx === idx ? 'active' : ''}`}
              onClick={() => {
                const last = lastImageRef.current!;
                runAnalysis(last.imageData, last.dataUrl, last.name, last.sourceType, params, idx);
              }}
            >
              {c.label}
            </button>
          ))}
        </div>
      )}

      {/* Status Banner */}
      {analysis && (
        <div className="status-bar">
          <div className={`status-pill ${statusTone}`}>
            <div className="status-left">
              {analysis.stage === 'decoded' ? (
                <CheckCircle2 size={15} />
              ) : (
                <XCircle size={15} />
              )}
              <span>{analysis.stageMessage}</span>
            </div>
            <div className="status-meta">
              {analysis.quality && (
                <>
                  <span>黒:{analysis.quality.dotCounts.black}</span>
                  <span>白:{analysis.quality.dotCounts.white}</span>
                  <span style={{ color: analysis.quality.dotCounts.ambiguous > 0 ? '#b45309' : undefined, fontWeight: analysis.quality.dotCounts.ambiguous > 0 ? 700 : 400 }}>
                    不明瞭:{analysis.quality.dotCounts.ambiguous}
                  </span>
                </>
              )}
              <span>{analysis.elapsedMs.toFixed(1)} ms</span>
            </div>
          </div>
        </div>
      )}

      {/* Main Split Inspector Workspace */}
      {analysis && (
        <main className="workspace">
          {/* Left Pane: Interactive Matrix Canvas + Real-time Threshold Controls */}
          <div>
            <MatrixCanvas
              analysis={analysis}
              layer={layer}
              onLayerChange={setLayer}
              selectedCodewordIndex={selectedCodewordIndex}
              onSelectCodeword={(idx) => {
                setSelectedCodewordIndex(idx);
              }}
              erasedCodewordSet={erasedCodewordSet}
            />

            {analysis._rawSamples && (
              <div className="panel" style={{ marginTop: 12 }}>
                <div className="threshold-controls" style={{ borderTop: 'none' }}>
                  <div className="slider-group">
                    <label>
                      <span>不明瞭マージン幅</span>
                      <span className="mono">±{params.ambiguityMargin}</span>
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={80}
                      value={params.ambiguityMargin}
                      onChange={(e) => updateParam('ambiguityMargin', Number(e.target.value))}
                    />
                  </div>
                  <div className="slider-group">
                    <label>
                      <span>許容セル内分散 σ</span>
                      <span className="mono">{params.maxStdDev}</span>
                    </label>
                    <input
                      type="range"
                      min={8}
                      max={110}
                      value={params.maxStdDev}
                      onChange={(e) => updateParam('maxStdDev', Number(e.target.value))}
                    />
                  </div>
                  <div className="slider-group">
                    <label>
                      <span>局所適応しきい値比率</span>
                      <span className="mono">{Math.round(params.localAdaptivity * 100)}%</span>
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(params.localAdaptivity * 100)}
                      onChange={(e) => updateParam('localAdaptivity', Number(e.target.value) / 100)}
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Right Pane: Tabbed Deep Inspector */}
          <section className="panel" aria-label="解析インスペクタ">
            <nav className="tabs-nav" role="tablist">
              {TABS.map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    id={`tab-${t.id}`}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === t.id}
                    className={`tab-btn ${activeTab === t.id ? 'active' : ''}`}
                    onClick={() => setActiveTab(t.id)}
                  >
                    <Icon size={13} />
                    {t.label}
                  </button>
                );
              })}
            </nav>

            <div className="tab-body">
              {activeTab === 'overview' && <OverviewTab analysis={analysis} />}
              {activeTab === 'quality' && <DotQualityTab analysis={analysis} />}
              {activeTab === 'segments' && <SegmentsTab analysis={analysis} />}
              {activeTab === 'rs' && (
                <RSTab
                  analysis={analysis}
                  erasureEnabled={erasureEnabled}
                  onToggleErasure={setErasureEnabled}
                  erasureThreshold={erasureThreshold}
                  onErasureThresholdChange={setErasureThreshold}
                  erasureResult={erasureResult}
                />
              )}
              {activeTab === 'mask' && <MaskTab analysis={analysis} />}
              {activeTab === 'raw' && (
                <RawHexTab
                  analysis={analysis}
                  selectedCodewordIndex={selectedCodewordIndex}
                  onSelectCodeword={(idx) => {
                    setSelectedCodewordIndex(idx);
                    if (idx !== null && layer === 'original') setLayer('dots');
                  }}
                />
              )}
            </div>
          </section>
        </main>
      )}

      <footer className="app-footer">
        <span>すべての画像処理・QR解析はブラウザ内で完結します（外部送信なし）。</span>
        <span>ドラッグ&amp;ドロップ / Ctrl+V 画像貼り付け対応 · ISO/IEC 18004 Model 2 (V1–V40)</span>
      </footer>

      {/* Drag & Drop Overlay */}
      {dragActive && (
        <div className="drop-overlay">
          <div className="drop-box">
            <Upload size={32} style={{ color: 'var(--accent)', marginBottom: 8 }} />
            <div style={{ fontWeight: 700, fontSize: 15 }}>画像をドロップして解析</div>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>
              PNG / JPEG / WebP に対応
            </div>
          </div>
        </div>
      )}

      {/* Camera Modal */}
      {cameraOpen && (
        <CameraModal
          onClose={() => setCameraOpen(false)}
          onCapture={(imageData, dataUrl, label) => {
            clearLastSourceImage();
            setActivePresetId('');
            runAnalysis(imageData, dataUrl, label, 'camera', params, 0);
          }}
        />
      )}

      {/* Image Crop Modal */}
      {pendingCrop && (
        <ImageCropModal
          key={pendingCrop.objectUrl}
          imageUrl={pendingCrop.objectUrl}
          fileName={pendingCrop.name}
          initialCrop={pendingCrop.initialCrop}
          onClose={handleCloseCropModal}
          onConfirm={handleConfirmCrop}
        />
      )}
    </div>
  );
}

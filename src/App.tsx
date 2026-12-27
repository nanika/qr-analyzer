import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Activity,
  Binary,
  Camera,
  CheckCircle2,
  Crop,
  Download,
  FileCode2,
  Globe,
  Grid3X3,
  Info,
  Loader2,
  QrCode,
  ShieldAlert,
  Upload,
  XCircle,
} from 'lucide-react';
import {
  reclassifyAnalysis,
  runErasureSimulation,
  type CandidateSummary,
} from './core/structural';
import { analyzeImageInWorker, disposeAnalyzeWorker } from './core/analyzeWorkerClient';
import { SAMPLE_PRESETS, generateSampleImage, type SamplePreset } from './core/samples';
import {
  DEFAULT_SAMPLING_PARAMS,
  type QRAnalysisResult,
  type SamplingParams,
} from './core/types';
import { changeAppLocale, getCoreT, getCurrentLocale, type Locale } from './i18n';
import { FALLBACK_LOCALE, normalizeLocaleTag, toIntlLocale } from './i18n/locale';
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

const TABS: Array<{ id: InspectorTab; labelKey: `tabs.${InspectorTab}`; icon: typeof Info }> = [
  { id: 'overview', labelKey: 'tabs.overview', icon: Info },
  { id: 'quality', labelKey: 'tabs.quality', icon: Activity },
  { id: 'segments', labelKey: 'tabs.segments', icon: FileCode2 },
  { id: 'rs', labelKey: 'tabs.rs', icon: ShieldAlert },
  { id: 'mask', labelKey: 'tabs.mask', icon: Grid3X3 },
  { id: 'raw', labelKey: 'tabs.raw', icon: Binary },
];

function getSampleTranslation(preset: SamplePreset, locale: Locale): { label: string; description: string } {
  const t = getCoreT(locale);
  return {
    label: t(`samples.items.${preset.id}.label`),
    description: t(`samples.items.${preset.id}.description`),
  };
}

function resolveDynamicSourceName(
  fallbackName: string,
  meta: { presetId?: string; capturedAt?: Date } | undefined,
  locale: Locale
): string {
  const coreT = getCoreT(locale);
  if (meta?.presetId) {
    const preset = SAMPLE_PRESETS.find((p) => p.id === meta.presetId);
    if (preset) {
      const { label } = getSampleTranslation(preset, locale);
      return coreT('samples.prefix', { label });
    }
  } else if (meta?.capturedAt) {
    return coreT('camera.sourceLabel', {
      time: meta.capturedAt.toLocaleTimeString(toIntlLocale(locale)),
    });
  }
  return fallbackName;
}

export default function App() {
  const { t, i18n } = useTranslation();
  const locale: Locale = normalizeLocaleTag(i18n.resolvedLanguage ?? i18n.language) ?? FALLBACK_LOCALE;

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastImageRef = useRef<{
    imageData: ImageData;
    dataUrl: string;
    name: string;
    sourceType: QRAnalysisResult['sourceType'];
    presetId?: string;
    capturedAt?: Date;
  } | null>(null);

  const [analysis, setAnalysis] = useState<QRAnalysisResult | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(true);
  const [hasLastImage, setHasLastImage] = useState(false);
  const [candidates, setCandidates] = useState<CandidateSummary[]>([]);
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

  const latestLocaleRef = useRef<Locale>(locale);
  const latestParamsRef = useRef<SamplingParams>(params);
  const activeJobIdRef = useRef(0);

  useEffect(() => {
    latestLocaleRef.current = locale;
  }, [locale]);

  useEffect(() => {
    latestParamsRef.current = params;
  }, [params]);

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
      disposeAnalyzeWorker();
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

  const dispatchAnalysis = useCallback(
    (
      imageData: ImageData,
      dataUrl: string,
      name: string,
      sourceType: QRAnalysisResult['sourceType'],
      targetParams: SamplingParams,
      cIdx = 0,
      targetLocale?: Locale,
      meta?: { presetId?: string; capturedAt?: Date }
    ) => {
      const effLocale = targetLocale ?? getCurrentLocale();
      const jobId = ++activeJobIdRef.current;
      lastImageRef.current = {
        imageData,
        dataUrl,
        name,
        sourceType,
        presetId: meta?.presetId,
        capturedAt: meta?.capturedAt,
      };

      void analyzeImageInWorker({
        imageData,
        sourceName: name,
        sourceType,
        originalImageUrl: dataUrl,
        samplingParams: targetParams,
        candidateIndex: cIdx,
        locale: effLocale,
      })
        .then((outcome) => {
          if (outcome.cancelled || activeJobIdRef.current !== jobId) return;

          let finalResult = outcome.result;
          const curLocale = latestLocaleRef.current;
          const curParams = latestParamsRef.current;
          const paramsChanged =
            curParams.ambiguityMargin !== targetParams.ambiguityMargin ||
            curParams.maxStdDev !== targetParams.maxStdDev ||
            curParams.localAdaptivity !== targetParams.localAdaptivity;

          if (curLocale !== effLocale || paramsChanged) {
            finalResult = reclassifyAnalysis(finalResult, curParams, curLocale);
          }
          if (curLocale !== effLocale) {
            const updatedName = resolveDynamicSourceName(finalResult.sourceName, meta, curLocale);
            finalResult = { ...finalResult, sourceName: updatedName };
            if (lastImageRef.current) {
              lastImageRef.current.name = updatedName;
            }
          }

          setHasLastImage(true);
          setAnalysis(finalResult);
          setCandidates(outcome.candidates);
          setCandidateIdx(cIdx);
          setSelectedCodewordIndex(null);
          setIsAnalyzing(false);
          if (finalResult.dimension === 0) setLayer('original');
        })
        .catch(() => {
          if (activeJobIdRef.current === jobId) {
            setIsAnalyzing(false);
          }
        });
    },
    []
  );

  const runAnalysis = useCallback(
    (
      imageData: ImageData,
      dataUrl: string,
      name: string,
      sourceType: QRAnalysisResult['sourceType'],
      targetParams: SamplingParams,
      cIdx = 0,
      targetLocale?: Locale,
      meta?: { presetId?: string; capturedAt?: Date }
    ) => {
      setIsAnalyzing(true);
      dispatchAnalysis(imageData, dataUrl, name, sourceType, targetParams, cIdx, targetLocale, meta);
    },
    [dispatchAnalysis]
  );

  const loadSample = useCallback(
    (preset: SamplePreset) => {
      clearLastSourceImage();
      setActivePresetId(preset.id);
      const curLocale = getCurrentLocale();
      const { label } = getSampleTranslation(preset, curLocale);
      const { imageData, dataUrl } = generateSampleImage(preset);
      runAnalysis(
        imageData,
        dataUrl,
        getCoreT(curLocale)('samples.prefix', { label }),
        'sample',
        params,
        0,
        curLocale,
        { presetId: preset.id }
      );
      setLayer('dots');
    },
    [clearLastSourceImage, params, runAnalysis]
  );

  // Load initial demonstration sample on mount (async via Worker; no synchronous setState)
  useEffect(() => {
    const initial = SAMPLE_PRESETS.find((p) => p.id === 'logo-damage') ?? SAMPLE_PRESETS[0];
    const curLocale = getCurrentLocale();
    const { label } = getSampleTranslation(initial, curLocale);
    const { imageData, dataUrl } = generateSampleImage(initial);
    dispatchAnalysis(
      imageData,
      dataUrl,
      getCoreT(curLocale)('samples.prefix', { label }),
      'sample',
      DEFAULT_SAMPLING_PARAMS,
      0,
      curLocale,
      { presetId: initial.id }
    );
  }, [dispatchAnalysis]);

  const handleSwitchLocale = useCallback(
    (next: Locale) => {
      if (next === locale) return;
      latestLocaleRef.current = next;
      changeAppLocale(next);

      // Re-localize active analysis and dynamic sourceName without re-running image detection
      setAnalysis((prev) => {
        if (!prev) return prev;
        const reclassified = reclassifyAnalysis(prev, params, next);
        const meta = lastImageRef.current ?? undefined;
        const updatedSourceName = resolveDynamicSourceName(reclassified.sourceName, meta, next);
        if (meta) meta.name = updatedSourceName;
        return { ...reclassified, sourceName: updatedSourceName };
      });
    },
    [locale, params]
  );

  const loadImageFile = useCallback((file: File, sourceType: CropSourceType = 'upload') => {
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
  }, []);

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
      runAnalysis(imageData, dataUrl, name, sourceType, params, 0, getCurrentLocale());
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
    latestParamsRef.current = next;
    setParams(next);
    if (analysis && analysis._rawSamples) {
      setAnalysis(reclassifyAnalysis(analysis, next, locale));
    }
  };

  // Erasure simulation result
  const erasureResult = useMemo(() => {
    if (!analysis || analysis.rsBlocks.length === 0) return null;
    return runErasureSimulation(analysis, erasureThreshold, locale);
  }, [analysis, erasureThreshold, locale]);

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
              <span className="brand-sub">{t('header.subtitle')}</span>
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
              {t('header.camera')}
            </button>
            <button
              id="btn-upload"
              type="button"
              className="btn"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={14} />
              {t('header.upload')}
            </button>
            {lastSourceImage && (
              <button
                id="btn-recrop"
                type="button"
                className="btn"
                onClick={handleReopenCrop}
              >
                <Crop size={14} />
                {t('header.recrop')}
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
              {t('header.exportJson')}
            </button>
            <div className="lang-toggle" role="group" aria-label={t('header.languageToggleAria')}>
              <Globe size={13} aria-hidden="true" style={{ color: 'var(--text-muted)', marginLeft: 4 }} />
              <button
                id="btn-lang-ja"
                type="button"
                className={`btn btn-sm ${locale === 'ja' ? 'btn-active' : ''}`}
                aria-pressed={locale === 'ja'}
                onClick={() => handleSwitchLocale('ja')}
              >
                JA
              </button>
              <button
                id="btn-lang-en"
                type="button"
                className={`btn btn-sm ${locale === 'en' ? 'btn-active' : ''}`}
                aria-pressed={locale === 'en'}
                onClick={() => handleSwitchLocale('en')}
              >
                EN
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Built-in Sample Presets */}
      <div className="sample-strip" aria-label={t('samples.stripAria')}>
        <span className="sample-strip-label">{t('samples.stripLabel')}</span>
        {SAMPLE_PRESETS.map((preset) => {
          const tr = getSampleTranslation(preset, locale);
          return (
            <button
              key={preset.id}
              type="button"
              className={`sample-chip ${activePresetId === preset.id ? 'active' : ''}`}
              onClick={() => loadSample(preset)}
              title={tr.description}
            >
              {tr.label}
            </button>
          );
        })}
      </div>

      {/* Multi-QR Candidate Selector */}
      {candidates.length > 1 && hasLastImage && (
        <div className="sample-strip" style={{ paddingTop: 6 }}>
          <span className="sample-strip-label">{t('candidates.stripLabel')}</span>
          {candidates.map((c, idx) => (
            <button
              key={c.id}
              type="button"
              className={`sample-chip ${candidateIdx === idx ? 'active' : ''}`}
              onClick={() => {
                const last = lastImageRef.current!;
                runAnalysis(last.imageData, last.dataUrl, last.name, last.sourceType, params, idx, locale, {
                  presetId: last.presetId,
                  capturedAt: last.capturedAt,
                });
              }}
            >
              {t(c.inverted ? 'candidates.labelInverted' : 'candidates.label', {
                index: idx + 1,
                version: c.version,
                dimension: c.dimension,
              })}
            </button>
          ))}
        </div>
      )}

      {/* Status Banner */}
      {(analysis || isAnalyzing) && (
        <div className="status-bar">
          <div className={`status-pill ${isAnalyzing ? '' : statusTone}`}>
            <div className="status-left">
              {isAnalyzing ? (
                <>
                  <Loader2 size={15} className="spin" />
                  <span>{t('status.analyzing')}</span>
                </>
              ) : analysis ? (
                <>
                  {analysis.stage === 'decoded' ? (
                    <CheckCircle2 size={15} />
                  ) : (
                    <XCircle size={15} />
                  )}
                  <span>{analysis.stageMessage}</span>
                </>
              ) : null}
            </div>
            {!isAnalyzing && analysis && (
              <div className="status-meta">
                {analysis.quality && (
                  <>
                    <span>{t('status.black', { count: analysis.quality.dotCounts.black })}</span>
                    <span>{t('status.white', { count: analysis.quality.dotCounts.white })}</span>
                    <span style={{ color: analysis.quality.dotCounts.ambiguous > 0 ? '#b45309' : undefined, fontWeight: analysis.quality.dotCounts.ambiguous > 0 ? 700 : 400 }}>
                      {t('status.ambiguous', { count: analysis.quality.dotCounts.ambiguous })}
                    </span>
                  </>
                )}
                <span>{analysis.elapsedMs.toFixed(1)} ms</span>
              </div>
            )}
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
                      <span>{t('sliders.ambiguityMargin')}</span>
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
                      <span>{t('sliders.maxStdDev')}</span>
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
                      <span>{t('sliders.localAdaptivity')}</span>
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
          <section className="panel" aria-label={t('tabs.inspectorAria')}>
            <nav className="tabs-nav" role="tablist">
              {TABS.map((tab) => {
                const Icon = tab.icon;
                return (
                  <button
                    key={tab.id}
                    id={`tab-${tab.id}`}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tab.id}
                    className={`tab-btn ${activeTab === tab.id ? 'active' : ''}`}
                    onClick={() => setActiveTab(tab.id)}
                  >
                    <Icon size={13} />
                    {t(tab.labelKey)}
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
        <span>{t('footer.privacy')}</span>
        <span>{t('footer.capabilities')}</span>
      </footer>

      {/* Drag & Drop Overlay */}
      {dragActive && (
        <div className="drop-overlay">
          <div className="drop-box">
            <Upload size={32} style={{ color: 'var(--accent)', marginBottom: 8 }} />
            <div style={{ fontWeight: 700, fontSize: 15 }}>{t('dropOverlay.title')}</div>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>
              {t('dropOverlay.subtitle')}
            </div>
          </div>
        </div>
      )}

      {/* Camera Modal */}
      {cameraOpen && (
        <CameraModal
          onClose={() => setCameraOpen(false)}
          onCapture={(imageData, dataUrl, capturedAt) => {
            clearLastSourceImage();
            setActivePresetId('');
            const curLocale = getCurrentLocale();
            const label = getCoreT(curLocale)('camera.sourceLabel', {
              time: capturedAt.toLocaleTimeString(toIntlLocale(curLocale)),
            });
            runAnalysis(imageData, dataUrl, label, 'camera', params, 0, curLocale, { capturedAt });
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

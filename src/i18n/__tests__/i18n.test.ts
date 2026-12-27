import { describe, expect, it } from 'vitest';
import { en } from '../locales/en';
import { ja } from '../locales/ja';
import { getCoreT } from '../index';
import { normalizeLocaleTag, resolveInitialLocale } from '../locale';
import { analyzeBinaryMatrix, reclassifyAnalysis } from '../../core/analyze';
import { analyzePayload } from '../../core/analyze/payload';
import { encodeQR } from '../../core/qr/encoder';
import { SAMPLE_PRESETS } from '../../core/samples';
import { DEFAULT_SAMPLING_PARAMS, type QRAnalysisResult } from '../../core/types';

function collectLeaves(obj: Record<string, unknown>, prefix = ''): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') {
      out.set(full, v);
    } else if (v && typeof v === 'object') {
      for (const [ck, cv] of collectLeaves(v as Record<string, unknown>, full)) {
        out.set(ck, cv);
      }
    }
  }
  return out;
}

function extractPlaceholders(str: string): string[] {
  const matches = str.match(/\{\{\s*[\w.]+\s*\}\}/g) ?? [];
  return Array.from(new Set(matches.map((m) => m.replace(/\s+/g, '')))).sort();
}

describe('Locale resolution', () => {
  it('normalizes BCP-47 tags correctly', () => {
    expect(normalizeLocaleTag('ja')).toBe('ja');
    expect(normalizeLocaleTag('ja-JP')).toBe('ja');
    expect(normalizeLocaleTag('JA_jp')).toBe('ja');
    expect(normalizeLocaleTag('en')).toBe('en');
    expect(normalizeLocaleTag('en-US')).toBe('en');
    expect(normalizeLocaleTag('fr-FR')).toBeNull();
    expect(normalizeLocaleTag('')).toBeNull();
  });

  it('prioritizes ?hl= query parameter over browser language', () => {
    expect(resolveInitialLocale('?hl=en', ['ja-JP'], 'ja-JP')).toBe('en');
    expect(resolveInitialLocale('?foo=1&hl=ja-JP', ['en-US'], 'en-US')).toBe('ja');
    // Unsupported hl value falls back to English
    expect(resolveInitialLocale('?hl=fr', ['ja-JP'], 'ja-JP')).toBe('en');
    // Empty hl falls back to browser language
    expect(resolveInitialLocale('?hl=', ['ja-JP'], 'ja-JP')).toBe('ja');
  });

  it('uses browser language list when ?hl= is absent and falls back to English', () => {
    expect(resolveInitialLocale('', ['ja-JP', 'en-US'], 'en-US')).toBe('ja');
    expect(resolveInitialLocale('', ['fr-FR', 'ja'], 'fr-FR')).toBe('ja');
    expect(resolveInitialLocale('', ['de-DE', 'es-ES'], 'de-DE')).toBe('en');
    expect(resolveInitialLocale('', [], 'ja-JP')).toBe('ja');
    expect(resolveInitialLocale('', [], 'ko-KR')).toBe('en');
  });
});

describe('Translation dictionary parity', () => {
  it('has identical keys and interpolation placeholders between en and ja', () => {
    const enLeaves = collectLeaves(en as unknown as Record<string, unknown>);
    const jaLeaves = collectLeaves(ja as unknown as Record<string, unknown>);

    expect(Array.from(jaLeaves.keys()).sort()).toEqual(Array.from(enLeaves.keys()).sort());

    for (const [key, enVal] of enLeaves) {
      const jaVal = jaLeaves.get(key);
      expect(jaVal, `Missing ja key: ${key}`).toBeDefined();
      expect(extractPlaceholders(jaVal!), `Placeholder mismatch at ${key}`).toEqual(
        extractPlaceholders(enVal)
      );
    }
  });

  it('covers every SAMPLE_PRESETS id in both en and ja dictionaries', () => {
    const tEn = getCoreT('en');
    const tJa = getCoreT('ja');
    for (const preset of SAMPLE_PRESETS) {
      const enLabel = tEn(`samples.items.${preset.id}.label`);
      const jaLabel = tJa(`samples.items.${preset.id}.label`);
      expect(enLabel).not.toBe(`samples.items.${preset.id}.label`);
      expect(jaLabel).not.toBe(`samples.items.${preset.id}.label`);
      expect(enLabel).not.toMatch(/[\u3040-\u30ff\u4e00-\u9faf]/);
    }
  });

  it('resolves pluralization keys correctly in en and ja', () => {
    const tEn = getCoreT('en');
    const tJa = getCoreT('ja');
    expect(tEn('rs.bytesFixed', { count: 1 })).toBe('1 byte fixed');
    expect(tEn('rs.bytesFixed', { count: 3 })).toBe('3 bytes fixed');
    expect(tJa('rs.bytesFixed', { count: 1 })).toBe('1 バイト訂正');
    expect(tJa('rs.bytesFixed', { count: 3 })).toBe('3 バイト訂正');
    expect(tEn('rs.repairedBitsUnit', { count: 1 })).toBe('dot');
    expect(tEn('rs.repairedBitsUnit', { count: 0 })).toBe('dots');
    expect(tJa('rs.repairedBitsUnit', { count: 1 })).toBe('ドット');
  });
});

describe('Localized core analysis output', () => {
  it('detects Wi-Fi weak WEP security finding in both English and Japanese', () => {
    const enRes = analyzePayload('WIFI:T:WEP;S:CafeGuest;P:12345;H:false;;', [], 'en');
    const jaRes = analyzePayload('WIFI:T:WEP;S:CafeGuest;P:12345;H:false;;', [], 'ja');

    expect(enRes.schemaLabel).toBe('Wi-Fi Configuration');
    expect(jaRes.schemaLabel).toBe('Wi-Fi 接続設定');
    expect(enRes.fields.find((f) => f.value === 'CafeGuest')?.label).toBe('SSID (Network Name)');
    expect(jaRes.fields.find((f) => f.value === 'CafeGuest')?.label).toBe('SSID (ネットワーク名)');
    expect(enRes.findings.some((f) => f.code === 'WEAK_WIFI')).toBe(true);
    expect(jaRes.findings.some((f) => f.code === 'WEAK_WIFI')).toBe(true);
  });

  it('produces localized stageMessage and quality labels in en and ja', () => {
    const enc = encodeQR([{ mode: 'alphanumeric', value: 'HELLO 123' }], 'M');
    const enRes = analyzeBinaryMatrix(enc.matrix, 'test', 'en');
    const jaRes = analyzeBinaryMatrix(enc.matrix, 'test', 'ja');

    expect(enRes.stageMessage).toContain('Decoded');
    expect(jaRes.stageMessage).toContain('デコード完了');
    expect(enRes.quality?.metrics[0].label).toBe('Symbol Contrast');
    expect(jaRes.quality?.metrics[0].label).toBe('シンボルコントラスト');
  });

  it('re-localizes both decoded and failed-detection results via reclassifyAnalysis', () => {
    const enc = encodeQR([{ mode: 'byte', value: 'https://example.com' }], 'M');
    const jaDecoded = analyzeBinaryMatrix(enc.matrix, 'test', 'ja');
    const enReclassified = reclassifyAnalysis(jaDecoded, DEFAULT_SAMPLING_PARAMS, 'en');
    expect(enReclassified.stageMessage).toContain('Decoded');
    expect(enReclassified.payload?.schemaLabel).toBe('Web URL');

    const failedJa: QRAnalysisResult = {
      id: 'failed-1',
      timestamp: 0,
      sourceName: 'broken.png',
      sourceType: 'upload',
      stage: 'failed-detection',
      stageMessage: ja.core.analyze.failedDetection,
      imageWidth: 100,
      imageHeight: 100,
      originalImageUrl: '',
      rectifiedMarginModules: 2,
      samplingParams: { ...DEFAULT_SAMPLING_PARAMS },
      dimension: 0,
      modules: [],
      maskPenalties: [],
      codewords: [],
      rsBlocks: [],
      totalCorrectedCodewords: 0,
      totalErrorCapacity: 0,
      totalCorrectedBits: 0,
      warnings: [ja.core.analyze.failedHintFinder, ja.core.analyze.failedHintGlare],
      elapsedMs: 1,
    };
    const failedEn = reclassifyAnalysis(failedJa, DEFAULT_SAMPLING_PARAMS, 'en');
    expect(failedEn.stageMessage).toBe(en.core.analyze.failedDetection);
    expect(failedEn.warnings).toEqual([en.core.analyze.failedHintFinder, en.core.analyze.failedHintGlare]);
  });
});

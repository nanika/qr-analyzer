import type { QRAnalysisResult, SamplingParams } from '../core/types';
import type { CandidateSummary } from '../core/structural';
import type { Locale } from '../i18n/locale';

export interface AnalyzeWorkerRequest {
  requestId: number;
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  sourceName: string;
  sourceType: QRAnalysisResult['sourceType'];
  originalImageUrl: string;
  samplingParams: SamplingParams;
  candidateIndex: number;
  locale: Locale;
}

export type AnalyzeWorkerResponse =
  | {
      requestId: number;
      ok: true;
      result: QRAnalysisResult;
      candidateCount: number;
      candidates: CandidateSummary[];
    }
  | {
      requestId: number;
      ok: false;
      error: string;
    };

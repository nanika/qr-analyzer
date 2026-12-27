import type { QRAnalysisResult, SamplingParams } from './types';
import type { CandidateSummary } from './structural';
import { renderRectifiedDataUrl } from './image/sample';
import type { Locale } from '../i18n/locale';
import type { AnalyzeWorkerRequest, AnalyzeWorkerResponse } from '../workers/analyzeWorkerTypes';

export interface AnalyzeWorkerParams {
  imageData: ImageData;
  sourceName: string;
  sourceType: QRAnalysisResult['sourceType'];
  originalImageUrl: string;
  samplingParams: SamplingParams;
  candidateIndex: number;
  locale: Locale;
}

export type AnalyzeWorkerOutcome =
  | {
      cancelled: true;
    }
  | {
      cancelled: false;
      result: QRAnalysisResult;
      candidateCount: number;
      candidates: CandidateSummary[];
    };

let activeWorker: Worker | null = null;
let pendingCancel: (() => void) | null = null;
let nextRequestId = 1;

function createWorker(): Worker {
  return new Worker(new URL('../workers/analyze.worker.ts', import.meta.url), { type: 'module' });
}

export function disposeAnalyzeWorker(): void {
  if (pendingCancel) {
    const cancel = pendingCancel;
    pendingCancel = null;
    cancel();
  }
  if (activeWorker) {
    activeWorker.terminate();
    activeWorker = null;
  }
}

/**
 * Run full QR image analysis inside a dedicated Web Worker.
 * - Cancels and terminates any in-flight worker job immediately when a new request arrives.
 * - Copies the RGBA buffer before transferring so the caller's ImageData is never detached.
 * - Renders `rectifiedImageUrl` on the main thread after receiving the homography.
 * - Falls back to dynamically imported synchronous execution if Worker is unavailable.
 */
export async function analyzeImageInWorker(
  params: AnalyzeWorkerParams
): Promise<AnalyzeWorkerOutcome> {
  const requestId = nextRequestId++;

  // Cancel any in-flight analysis immediately so heavy thorough search does not block newer input
  if (pendingCancel) {
    const cancel = pendingCancel;
    pendingCancel = null;
    cancel();
    if (activeWorker) {
      activeWorker.terminate();
      activeWorker = null;
    }
  }

  if (typeof Worker === 'undefined') {
    const { analyzeImageData } = await import('./analyze');
    const out = analyzeImageData(
      params.imageData,
      params.sourceName,
      params.sourceType,
      params.originalImageUrl,
      params.samplingParams,
      params.candidateIndex,
      params.locale,
      true
    );
    return { cancelled: false, ...out };
  }

  if (!activeWorker) {
    activeWorker = createWorker();
  }
  const worker = activeWorker;

  return new Promise<AnalyzeWorkerOutcome>((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      if (pendingCancel === cancelThis) {
        pendingCancel = null;
      }
    };

    const cancelThis = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ cancelled: true });
    };

    const onMessage = (ev: MessageEvent<AnalyzeWorkerResponse>) => {
      const msg = ev.data;
      if (msg.requestId !== requestId || settled) return;
      settled = true;
      cleanup();

      if (!msg.ok) {
        reject(new Error(msg.error));
        return;
      }

      const result = msg.result;
      if (result.homography && result.dimension > 0 && typeof document !== 'undefined') {
        result.rectifiedImageUrl = renderRectifiedDataUrl(
          params.imageData.data,
          params.imageData.width,
          params.imageData.height,
          result.homography,
          result.dimension,
          result.rectifiedMarginModules || 2
        );
      }

      resolve({
        cancelled: false,
        result,
        candidateCount: msg.candidateCount,
        candidates: msg.candidates,
      });
    };

    const onError = (ev: ErrorEvent) => {
      if (settled) return;
      settled = true;
      cleanup();
      // Reset broken worker instance so next request starts clean
      if (activeWorker === worker) {
        worker.terminate();
        activeWorker = null;
      }
      reject(new Error(ev.message || 'Worker execution failed'));
    };

    pendingCancel = cancelThis;
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);

    // Copy RGBA bytes so transferring does not detach caller's ImageData
    const rgbaCopy = new Uint8ClampedArray(params.imageData.data);
    const req: AnalyzeWorkerRequest = {
      requestId,
      rgba: rgbaCopy,
      width: params.imageData.width,
      height: params.imageData.height,
      sourceName: params.sourceName,
      sourceType: params.sourceType,
      originalImageUrl: params.originalImageUrl,
      samplingParams: params.samplingParams,
      candidateIndex: params.candidateIndex,
      locale: params.locale,
    };
    worker.postMessage(req, [rgbaCopy.buffer]);
  });
}

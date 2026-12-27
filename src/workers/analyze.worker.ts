import { analyzeImageData } from '../core/analyze';
import type { AnalyzeWorkerRequest, AnalyzeWorkerResponse } from './analyzeWorkerTypes';

interface WorkerScope {
  addEventListener(type: 'message', listener: (ev: MessageEvent<AnalyzeWorkerRequest>) => void): void;
  postMessage(message: AnalyzeWorkerResponse): void;
}

const workerScope = globalThis as unknown as WorkerScope;

workerScope.addEventListener('message', (event: MessageEvent<AnalyzeWorkerRequest>) => {
  const req = event.data;
  try {
    const imageDataLike = {
      data: req.rgba,
      width: req.width,
      height: req.height,
      colorSpace: 'srgb',
    } as ImageData;

    const { result, candidateCount, candidates } = analyzeImageData(
      imageDataLike,
      req.sourceName,
      req.sourceType,
      req.originalImageUrl,
      req.samplingParams,
      req.candidateIndex,
      req.locale,
      false
    );

    workerScope.postMessage({
      requestId: req.requestId,
      ok: true,
      result,
      candidateCount,
      candidates,
    });
  } catch (err) {
    workerScope.postMessage({
      requestId: req.requestId,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

export type ECLevel = 'L' | 'M' | 'Q' | 'H';

export type DotClass = 'white' | 'black' | 'ambiguous';

export type ModuleRole =
  | 'finder'
  | 'separator'
  | 'timing'
  | 'alignment'
  | 'darkModule'
  | 'format'
  | 'version'
  | 'data'
  | 'ec'
  | 'remainder';

export type SegmentMode =
  | 'numeric'
  | 'alphanumeric'
  | 'byte'
  | 'kanji'
  | 'eci'
  | 'structuredAppend'
  | 'fnc1First'
  | 'fnc1Second'
  | 'terminator'
  | 'unknown';

export interface Point2D {
  x: number;
  y: number;
}

export interface DetectedCorners {
  topLeft: Point2D;
  topRight: Point2D;
  bottomRight: Point2D;
  bottomLeft: Point2D;
  finderTopLeft: Point2D;
  finderTopRight: Point2D;
  finderBottomLeft: Point2D;
  alignmentHint?: Point2D;
  method: 'custom-finder' | 'jsqr-fallback' | 'synthetic';
  inverted: boolean;
  mirrored: boolean;
  estimatedModuleSizePx: number;
  confidence: number;
}

export interface SamplingParams {
  /** Margin half-width around local threshold in luminance [0..127] */
  ambiguityMargin: number;
  /** Maximum acceptable intra-cell std-dev before marking ambiguous [5..120] */
  maxStdDev: number;
  /** Sample window ratio inside each module [0.2..0.8] */
  sampleRatio: number;
  /** Global vs local threshold blend [0=global, 1=local] */
  localAdaptivity: number;
}

export const DEFAULT_SAMPLING_PARAMS: SamplingParams = {
  ambiguityMargin: 22,
  maxStdDev: 42,
  sampleRatio: 0.44,
  localAdaptivity: 0.65,
};

export interface ModuleSample {
  row: number;
  col: number;
  /** Weighted center luminance [0..255] (normalized so dark < light even for inverted QR) */
  luminance: number;
  /** Raw un-inverted luminance [0..255] */
  rawLuminance: number;
  /** Intra-module luminance standard deviation */
  stdDev: number;
  /** Local adaptive threshold used for this cell */
  localThreshold: number;
  /** Signed margin from threshold (positive = lighter/white, negative = darker/black) */
  signedMargin: number;
  /** Edge sharpness / bleed indicator [0..1] */
  edgeBleed: number;
  /** Confidence [0..1] that the binary reading is correct */
  confidence: number;
  /** 3-value classification */
  dotClass: DotClass;
  /** Observed raw bit (1 = black/dark, 0 = white/light) */
  observedBit: 0 | 1;
  /** Reason if marked ambiguous */
  ambiguityReason?: 'low-margin' | 'high-variance' | 'both';
  /** Structural role once version is known */
  role?: ModuleRole;
  /** Mask bit applied at this cell (0 or 1) if in data/ec/remainder area */
  maskBit?: 0 | 1;
  /** Unmasked observed bit */
  unmaskedBit?: 0 | 1;
  /** Bit after Reed-Solomon / BCH error correction */
  correctedBit?: 0 | 1;
  /** True if error correction changed this module from observedBit */
  wasCorrected?: boolean;
  /** Interleaved codeword index (0-based) */
  interleavedCodewordIndex?: number;
  /** RS block index (0-based) */
  blockIndex?: number;
  /** Codeword index inside the RS block (0-based) */
  blockCodewordIndex?: number;
  /** Bit index inside the codeword (0 = MSB, 7 = LSB) */
  bitInCodeword?: number;
  /** True if this cell belongs to a codeword flagged as erased in erasure sim */
  inErasedCodeword?: boolean;
}

export interface QuietZoneInfo {
  topModules: number;
  bottomModules: number;
  leftModules: number;
  rightModules: number;
  minModules: number;
  compliant: boolean;
  avgLuminance: number;
}

export interface FormatInfoResult {
  valid: boolean;
  ecLevel: ECLevel;
  maskPattern: number;
  rawBitsA: number;
  rawBitsB: number;
  unmaskedBitsA: number;
  unmaskedBitsB: number;
  correctedBits: number;
  hammingDistanceA: number;
  hammingDistanceB: number;
  copiesMatch: boolean;
  selectedSource: 'A' | 'B' | 'best-match';
  /** Format info bit string (15 bits, masked) */
  rawBinaryA: string;
  rawBinaryB: string;
  correctedBinary: string;
}

export interface VersionInfoResult {
  applicable: boolean;
  version: number;
  valid: boolean;
  rawBitsA: number;
  rawBitsB: number;
  correctedBits: number;
  hammingDistanceA: number;
  hammingDistanceB: number;
  copiesMatch: boolean;
  rawBinaryA: string;
  rawBinaryB: string;
  correctedBinary: string;
}

export interface MaskPenaltyBreakdown {
  mask: number;
  formula: string;
  rule1: number; // Adjacent same-color runs
  rule2: number; // 2x2 blocks
  rule3: number; // Finder-like patterns
  rule4: number; // Dark ratio deviation from 50%
  darkRatio: number;
  total: number;
  isActual: boolean;
  isOptimal: boolean;
}

export interface CodewordMeta {
  interleavedIndex: number;
  blockIndex: number;
  blockCodewordIndex: number;
  isEC: boolean;
  observedValue: number;
  correctedValue: number;
  wasCorrected: boolean;
  /** Number of ambiguous modules inside this codeword (0..8) */
  ambiguousBits: number;
  /** Lowest module confidence inside this codeword */
  minConfidence: number;
  /** Cells belonging to this codeword in MSB..LSB order */
  cells: Array<{ row: number; col: number }>;
}

export interface RSBlockResult {
  blockIndex: number;
  group: 1 | 2;
  dataCodewords: number;
  ecCodewords: number;
  totalCodewords: number;
  maxCorrectableErrors: number;
  observedBytes: number[];
  correctedBytes: number[];
  syndromes: number[];
  hasErrors: boolean;
  success: boolean;
  errorCount: number;
  erasureCount: number;
  errorPositions: number[]; // indices in block [0..total-1]
  errorMagnitudes: number[];
  erasurePositions: number[];
  uncorrectableReason?: string;
}

export interface ErasureSimulationResult {
  triggered: boolean;
  maxAmbiguousThreshold: number;
  erasedCodewordsPerBlock: number[];
  totalErasedCodewords: number;
  allBlocksDecoded: boolean;
  blocks: RSBlockResult[];
  decodedTextPreview?: string;
}

export interface DecodedSegment {
  index: number;
  mode: SegmentMode;
  modeBits: string;
  modeLabel: string;
  bitOffset: number;
  bitLength: number;
  countBitsLength: number;
  charCount: number;
  rawBytes: number[];
  rawBitsPreview: string;
  text: string;
  eciAssignment?: number;
  eciName?: string;
  structuredAppend?: {
    sequenceIndex: number;
    totalCount: number;
    parity: number;
  };
  warning?: string;
}

export interface BitstreamResult {
  segments: DecodedSegment[];
  totalDataBitsCapacity: number;
  usedBits: number;
  terminatorPresent: boolean;
  paddingBytes: number[];
  paddingValid: boolean;
  remainderBits: number[];
  remainderBitCount: number;
  utilizationRatio: number;
  primaryText: string;
  allRawDataBytes: number[];
  encodingVariants: Array<{
    encoding: string;
    label: string;
    text: string;
    replacementCount: number;
    recommended: boolean;
  }>;
  errors: string[];
}

export interface QualityMetric {
  key: string;
  label: string;
  value: string;
  numericValue: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  score: number; // 0..4
  description: string;
}

export interface QualityReport {
  overallGrade: 'A' | 'B' | 'C' | 'D' | 'F';
  overallScore: number; // 0..4
  metrics: QualityMetric[];
  symbolContrast: number;
  minModulation: number;
  globalThreshold: number;
  whiteMean: number;
  blackMean: number;
  whiteStd: number;
  blackStd: number;
  dotCounts: {
    white: number;
    black: number;
    ambiguous: number;
    total: number;
    whiteRatio: number;
    blackRatio: number;
    ambiguousRatio: number;
  };
  roleCounts: Record<ModuleRole, { total: number; ambiguous: number; corrected: number }>;
  histogram: number[]; // 256 bins of normalized cell luminances
  imageSharpness: number;
  axialNonuniformity: number;
  gridNonuniformity: number;
  fixedPatternDamageScore: number;
  quietZone: QuietZoneInfo;
}

export type PayloadSchemaType =
  | 'url'
  | 'wifi'
  | 'vcard'
  | 'mecard'
  | 'mailto'
  | 'tel'
  | 'sms'
  | 'geo'
  | 'otpauth'
  | 'gs1'
  | 'text';

export interface SecurityFinding {
  severity: 'info' | 'warning' | 'danger';
  code: string;
  title: string;
  detail: string;
}

export interface PayloadAnalysis {
  schemaType: PayloadSchemaType;
  schemaLabel: string;
  fields: Array<{ label: string; value: string }>;
  findings: SecurityFinding[];
  specialChars: Array<{
    index: number;
    codePoint: string;
    name: string;
    category: 'control' | 'invisible' | 'bidi' | 'bom' | 'whitespace';
  }>;
  byteLengthUtf8: number;
  charLength: number;
  hasBom: boolean;
  lineEnding: 'none' | 'LF' | 'CRLF' | 'CR' | 'mixed';
}

export type AnalysisStage =
  | 'failed-detection'
  | 'sampled-only'
  | 'format-decoded'
  | 'rs-failed'
  | 'decoded';

export interface QRAnalysisResult {
  id: string;
  timestamp: number;
  sourceName: string;
  sourceType: 'upload' | 'camera' | 'sample' | 'paste' | 'drop';
  stage: AnalysisStage;
  stageMessage: string;
  /** Original image dimensions */
  imageWidth: number;
  imageHeight: number;
  /** Data URL of the original image for preview */
  originalImageUrl: string;
  /** Data URL of the perspective-rectified square image (including quiet zone margin) */
  rectifiedImageUrl?: string;
  /** Quiet zone modules included in rectifiedImageUrl on each side */
  rectifiedMarginModules: number;
  /** Detected corner & transform info */
  detection?: DetectedCorners;
  /** Homography mapping normalized module coords (col, row) -> image (x, y) */
  homography?: number[];
  /** Sampling parameters used */
  samplingParams: SamplingParams;
  /** QR Version (1..40) */
  version?: number;
  /** Module dimension N = 17 + 4V */
  dimension: number;
  /** Sampled module matrix [row][col] */
  modules: ModuleSample[][];
  /** Format information decoding result */
  formatInfo?: FormatInfoResult;
  /** Version information decoding result */
  versionInfo?: VersionInfoResult;
  /** Effective EC level */
  ecLevel?: ECLevel;
  /** Effective mask pattern 0..7 */
  maskPattern?: number;
  /** Mask evaluation across all 8 masks */
  maskPenalties: MaskPenaltyBreakdown[];
  /** All interleaved codewords with coordinates */
  codewords: CodewordMeta[];
  /** Reed-Solomon decoding results per block */
  rsBlocks: RSBlockResult[];
  /** Total corrected codewords across all blocks */
  totalCorrectedCodewords: number;
  /** Total correctable error capacity across all blocks */
  totalErrorCapacity: number;
  /** Total corrected module bits (observed != corrected) */
  totalCorrectedBits: number;
  /** Decoded bitstream & segments */
  bitstream?: BitstreamResult;
  /** Quality & dot inspection report */
  quality?: QualityReport;
  /** Payload meaning & security inspection */
  payload?: PayloadAnalysis;
  /** Warnings accumulated along the pipeline */
  warnings: string[];
  /** Elapsed processing time in ms */
  elapsedMs: number;
  /** All raw luminance samples for fast slider re-classification */
  _rawSamples?: {
    luminance: Float32Array;
    rawLuminance: Float32Array;
    stdDev: Float32Array;
    localThreshold: Float32Array;
    edgeBleed: Float32Array;
    globalThreshold: number;
    quietZone: QuietZoneInfo;
    imageSharpness: number;
  };
}

export interface DetectedCandidate {
  id: number;
  label: string;
  corners: DetectedCorners;
}

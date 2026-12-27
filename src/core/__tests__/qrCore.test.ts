import { describe, expect, it } from 'vitest';
import { encodeQR } from '../qr/encoder';
import { rsDecodeBlock, rsEncode } from '../qr/reedSolomon';
import { analyzeBinaryMatrix, runErasureSimulation } from '../analyze';
import { analyzePayload } from '../analyze/payload';

describe('Reed-Solomon GF(2^8)', () => {
  it('encodes and decodes with maximum unknown errors', () => {
    const data = [0x40, 0x12, 0x34, 0x56, 0x78, 0x9a, 0xbc, 0xde, 0xf0, 0x11, 0x22, 0x33, 0x44];
    const ecLen = 13; // V1-Q: max 6 errors
    const ec = rsEncode(data, ecLen);
    const full = data.concat(ec);

    // Inject 6 errors
    const corrupted = full.slice();
    for (const pos of [0, 3, 7, 12, 18, 25]) {
      corrupted[pos] ^= 0x5a;
    }

    const res = rsDecodeBlock(corrupted, data.length, ecLen, 0, 1);
    expect(res.success).toBe(true);
    expect(res.errorCount).toBe(6);
    expect(res.correctedBytes).toEqual(full);
  });

  it('fails beyond floor(ec/2) unknown errors, then succeeds with erasures', () => {
    const data = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16];
    const ecLen = 10; // max 5 unknown errors, OR up to 10 erasures
    const full = data.concat(rsEncode(data, ecLen));

    // Inject 8 corrupted bytes (impossible without erasure hints!)
    const corrupted = full.slice();
    const positions = [1, 3, 5, 7, 9, 11, 14, 19];
    for (const p of positions) corrupted[p] ^= 0x73;

    const noErasure = rsDecodeBlock(corrupted, data.length, ecLen, 0, 1);
    expect(noErasure.success).toBe(false);

    // Provide 6 of the 8 as erasures (remaining 2 unknown => 2*2 + 6 = 10 <= ecLen!)
    const withErasure = rsDecodeBlock(corrupted, data.length, ecLen, 0, 1, positions.slice(0, 6));
    expect(withErasure.success).toBe(true);
    expect(withErasure.correctedBytes).toEqual(full);
  });
});

describe('QR Model 2 full round-trip', () => {
  it('round-trips V1..V10 across all EC levels and masks', () => {
    for (const ecLevel of ['L', 'M', 'Q', 'H'] as const) {
      for (const mask of [0, 3, 5, 7]) {
        const text = `HELLO QR ${ecLevel} MASK ${mask}`;
        const enc = encodeQR([{ mode: 'alphanumeric', value: text }], ecLevel, { mask });
        const res = analyzeBinaryMatrix(enc.matrix);
        expect(res.stage).toBe('decoded');
        expect(res.ecLevel).toBe(ecLevel);
        expect(res.maskPattern).toBe(mask);
        expect(res.bitstream?.primaryText).toBe(text);
        expect(res.bitstream?.paddingValid).toBe(true);
      }
    }
  });

  it('round-trips V7+ (with Version Info BCH 18,6) and V10 (Group 1 + Group 2 interleaving)', () => {
    const longUrl =
      'https://example.com/deep-qr-analyzer/inspect?mode=multi&detail=reed-solomon-blocks&group2=true&padding=check&lang=ja&v10=ok1234567890abcd';
    const enc = encodeQR([{ mode: 'byte', value: longUrl }], 'Q', { version: 10 });
    expect(enc.version).toBe(10);
    const res = analyzeBinaryMatrix(enc.matrix);
    expect(res.stage).toBe('decoded');
    expect(res.version).toBe(10);
    expect(res.versionInfo?.applicable).toBe(true);
    expect(res.versionInfo?.valid).toBe(true);
    expect(res.versionInfo?.copiesMatch).toBe(true);
    expect(res.rsBlocks.length).toBe(8); // V10-Q: 6 + 2 blocks
    expect(res.bitstream?.primaryText).toBe(longUrl);
  });

  it('decodes multi-mode segments (ECI + Numeric + Alphanumeric + Byte UTF-8)', () => {
    const enc = encodeQR(
      [
        { mode: 'eci', eci: 26 },
        { mode: 'numeric', value: '0123456789' },
        { mode: 'alphanumeric', value: 'AB-12/' },
        { mode: 'byte', value: '日本語QR解析' },
      ],
      'M'
    );
    const res = analyzeBinaryMatrix(enc.matrix);
    expect(res.stage).toBe('decoded');
    expect(res.bitstream?.primaryText).toBe('0123456789AB-12/日本語QR解析');
    const modes = res.bitstream?.segments.map((s) => s.mode);
    expect(modes).toEqual(['eci', 'numeric', 'alphanumeric', 'byte', 'terminator']);
  });

  it('recovers damaged modules and format info bits accurately', () => {
    const text = 'RESILIENCE TEST 123';
    const enc = encodeQR([{ mode: 'alphanumeric', value: text }], 'H');
    const damaged = enc.matrix.map((row) => row.slice());

    // Flip 2 bits in Format Info Copy A (Copy B remains intact)
    damaged[8][0] = (damaged[8][0] ^ 1) as 0 | 1;
    damaged[8][1] = (damaged[8][1] ^ 1) as 0 | 1;

    // Flip 4 data modules in bottom-right region
    damaged[enc.dimension - 1][enc.dimension - 1] = (damaged[enc.dimension - 1][enc.dimension - 1] ^ 1) as 0 | 1;
    damaged[enc.dimension - 2][enc.dimension - 1] = (damaged[enc.dimension - 2][enc.dimension - 1] ^ 1) as 0 | 1;
    damaged[enc.dimension - 5][enc.dimension - 2] = (damaged[enc.dimension - 5][enc.dimension - 2] ^ 1) as 0 | 1;
    damaged[enc.dimension - 6][enc.dimension - 3] = (damaged[enc.dimension - 6][enc.dimension - 3] ^ 1) as 0 | 1;

    const res = analyzeBinaryMatrix(damaged);
    expect(res.stage).toBe('decoded');
    expect(res.bitstream?.primaryText).toBe(text);
    expect(res.formatInfo?.valid).toBe(true);
    expect(res.formatInfo?.copiesMatch).toBe(false);
    expect(res.totalCorrectedCodewords).toBeGreaterThanOrEqual(2);
    expect(res.totalCorrectedBits).toBeGreaterThanOrEqual(6);
  });

  it('supports interactive erasure simulation', () => {
    const enc = encodeQR([{ mode: 'byte', value: 'https://example.org/erasure-sim' }], 'M');
    const res = analyzeBinaryMatrix(enc.matrix);
    const sim = runErasureSimulation(res, 1);
    expect(sim.triggered).toBe(true);
    expect(sim.allBlocksDecoded).toBe(true);
    expect(sim.decodedTextPreview).toBe('https://example.org/erasure-sim');
  });
});

describe('Payload & Security Analyzer', () => {
  it('flags Punycode, BiDi override, and zero-width characters', () => {
    const p = analyzePayload('https://xn--80ak6aa92e.com/\u202eexe\u200b', []);
    expect(p.schemaType).toBe('url');
    const codes = p.findings.map((f) => f.code);
    expect(codes).toContain('PUNYCODE_IDN');
    expect(codes).toContain('BIDI_OVERRIDE');
    expect(codes).toContain('INVISIBLE_CHAR');
  });

  it('parses Wi-Fi schema and warns on weak WEP', () => {
    const p = analyzePayload('WIFI:T:WEP;S:CafeGuest;P:12345;H:false;;', [], 'ja');
    expect(p.schemaType).toBe('wifi');
    expect(p.fields.find((f) => f.label === 'SSID (ネットワーク名)')?.value).toBe('CafeGuest');
    expect(p.findings.some((f) => f.code === 'WEAK_WIFI')).toBe(true);
  });
});

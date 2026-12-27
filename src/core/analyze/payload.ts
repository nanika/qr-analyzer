import type { DecodedSegment, PayloadAnalysis, PayloadSchemaType, SecurityFinding } from '../types';
import { getCoreT, type Locale } from '../../i18n';

const SHORTENER_HOSTS = new Set([
  'bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd', 'buff.ly', 'rebrand.ly',
  'cutt.ly', 'shorturl.at', 'x.gd', 'tiny.cc', 'rb.gy',
]);

type SpecialCharMeta = {
  fixedName?: string;
  key?: keyof typeof SPECIAL_CHAR_KEYS;
  category: PayloadAnalysis['specialChars'][0]['category'];
};

const SPECIAL_CHAR_KEYS = {
  0x00a0: 'core.payload.specialChars.u00a0',
  0x200b: 'core.payload.specialChars.u200b',
  0x200c: 'core.payload.specialChars.u200c',
  0x200d: 'core.payload.specialChars.u200d',
  0x202a: 'core.payload.specialChars.u202a',
  0x202b: 'core.payload.specialChars.u202b',
  0x202c: 'core.payload.specialChars.u202c',
  0x202d: 'core.payload.specialChars.u202d',
  0x202e: 'core.payload.specialChars.u202e',
  0x2066: 'core.payload.specialChars.u2066',
  0x2067: 'core.payload.specialChars.u2067',
  0x2069: 'core.payload.specialChars.u2069',
} as const;

const SPECIAL_CHARS: Record<number, SpecialCharMeta> = {
  0x0000: { fixedName: 'NUL (Null)', category: 'control' },
  0x0007: { fixedName: 'BEL (Bell)', category: 'control' },
  0x0008: { fixedName: 'BS (Backspace)', category: 'control' },
  0x001b: { fixedName: 'ESC (Escape)', category: 'control' },
  0x001d: { fixedName: 'GS (Group Separator / FNC1)', category: 'control' },
  0x007f: { fixedName: 'DEL (Delete)', category: 'control' },
  0x00a0: { key: 0x00a0, category: 'whitespace' },
  0x200b: { key: 0x200b, category: 'invisible' },
  0x200c: { key: 0x200c, category: 'invisible' },
  0x200d: { key: 0x200d, category: 'invisible' },
  0x202a: { key: 0x202a, category: 'bidi' },
  0x202b: { key: 0x202b, category: 'bidi' },
  0x202c: { key: 0x202c, category: 'bidi' },
  0x202d: { key: 0x202d, category: 'bidi' },
  0x202e: { key: 0x202e, category: 'bidi' },
  0x2066: { key: 0x2066, category: 'bidi' },
  0x2067: { key: 0x2067, category: 'bidi' },
  0x2069: { key: 0x2069, category: 'bidi' },
  0xfeff: { fixedName: 'BOM / ZWNBSP', category: 'bom' },
};

function unescapeWifi(s: string): string {
  return s.replace(/\\([\\;,:])/g, '$1');
}

function parseWifi(
  text: string,
  t: ReturnType<typeof getCoreT>
): { fields: Array<{ label: string; value: string }>; encryption?: string } {
  const body = text.slice(5);
  const fields: Array<{ label: string; value: string }> = [];
  const regex = /([TSPH]):((?:\\.|[^;])*);/g;
  let match: RegExpExecArray | null;
  let encryption: string | undefined;
  const labels: Record<string, string> = {
    T: t('core.payload.fields.wifiT'),
    S: t('core.payload.fields.wifiS'),
    P: t('core.payload.fields.wifiP'),
    H: t('core.payload.fields.wifiH'),
  };
  while ((match = regex.exec(body)) !== null) {
    const val = unescapeWifi(match[2]);
    if (match[1] === 'T') encryption = val.toUpperCase();
    fields.push({ label: labels[match[1]] ?? match[1], value: val });
  }
  return { fields, encryption };
}

function parseVCard(
  text: string,
  t: ReturnType<typeof getCoreT>
): Array<{ label: string; value: string }> {
  const lines = text.split(/\r?\n/);
  const map: Record<string, string> = {
    FN: t('core.payload.fields.vcardFN'),
    N: t('core.payload.fields.vcardN'),
    ORG: t('core.payload.fields.vcardORG'),
    TITLE: t('core.payload.fields.vcardTITLE'),
    TEL: t('core.payload.fields.vcardTEL'),
    EMAIL: t('core.payload.fields.vcardEMAIL'),
    URL: t('core.payload.fields.vcardURL'),
    ADR: t('core.payload.fields.vcardADR'),
    NOTE: t('core.payload.fields.vcardNOTE'),
  };
  const fields: Array<{ label: string; value: string }> = [];
  for (const line of lines) {
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const rawKey = line.slice(0, colon).split(';')[0].toUpperCase();
    const val = line.slice(colon + 1).trim();
    if (rawKey === 'BEGIN' || rawKey === 'END' || rawKey === 'VERSION' || !val) continue;
    fields.push({ label: map[rawKey] ?? rawKey, value: val });
  }
  return fields;
}

export function analyzePayload(
  text: string,
  segments: DecodedSegment[],
  locale?: Locale
): PayloadAnalysis {
  const t = getCoreT(locale);
  const findings: SecurityFinding[] = [];
  const specialChars: PayloadAnalysis['specialChars'] = [];

  // Inspect special / invisible / control characters
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (SPECIAL_CHARS[code]) {
      const info = SPECIAL_CHARS[code];
      const name = info.fixedName ?? (info.key ? t(SPECIAL_CHAR_KEYS[info.key]) : t('core.payload.controlChar'));
      specialChars.push({
        index: i,
        codePoint: `U+${code.toString(16).toUpperCase().padStart(4, '0')}`,
        name,
        category: info.category,
      });
    } else if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
      specialChars.push({
        index: i,
        codePoint: `U+${code.toString(16).toUpperCase().padStart(4, '0')}`,
        name: t('core.payload.controlChar'),
        category: 'control',
      });
    }
  }

  const hasBom = text.charCodeAt(0) === 0xfeff;
  const hasCRLF = /\r\n/.test(text);
  const stripped = text.replace(/\r\n/g, '');
  const hasLF = /\n/.test(stripped);
  const hasCR = /\r/.test(stripped);
  const lineEnding: PayloadAnalysis['lineEnding'] =
    hasCRLF && (hasLF || hasCR) ? 'mixed' : hasLF && hasCR ? 'mixed' : hasCRLF ? 'CRLF' : hasLF ? 'LF' : hasCR ? 'CR' : 'none';

  // Detect invisible / BiDi security risks
  if (specialChars.some((c) => c.category === 'bidi')) {
    findings.push({
      severity: 'danger',
      code: 'BIDI_OVERRIDE',
      title: t('core.payload.findings.bidiTitle'),
      detail: t('core.payload.findings.bidiDetail'),
    });
  }
  if (specialChars.some((c) => c.category === 'invisible')) {
    findings.push({
      severity: 'warning',
      code: 'INVISIBLE_CHAR',
      title: t('core.payload.findings.invisibleTitle'),
      detail: t('core.payload.findings.invisibleDetail'),
    });
  }
  if (specialChars.some((c) => c.category === 'control')) {
    findings.push({
      severity: 'info',
      code: 'CONTROL_CHAR',
      title: t('core.payload.findings.controlTitle'),
      detail: t('core.payload.findings.controlDetail'),
    });
  }

  // Schema detection
  const trimmed = text.trim();
  const hasFnc1 = segments.some((s) => s.mode === 'fnc1First' || s.mode === 'fnc1Second');
  let schemaType: PayloadSchemaType = 'text';
  let schemaLabel: string = t('core.payload.schemas.text');
  let fields: Array<{ label: string; value: string }> = [];

  if (hasFnc1) {
    schemaType = 'gs1';
    schemaLabel = t('core.payload.schemas.gs1');
    fields = [{ label: t('core.payload.fields.gs1Body'), value: trimmed.replaceAll('\u001d', '<GS>') }];
  } else if (/^WIFI:/i.test(trimmed)) {
    schemaType = 'wifi';
    schemaLabel = t('core.payload.schemas.wifi');
    const parsedWifi = parseWifi(trimmed, t);
    fields = parsedWifi.fields;
    const enc = parsedWifi.encryption;
    if (enc === 'WEP' || enc === 'NOPASS') {
      findings.push({
        severity: 'warning',
        code: 'WEAK_WIFI',
        title: t('core.payload.findings.weakWifiTitle', { enc }),
        detail: t('core.payload.findings.weakWifiDetail'),
      });
    }
  } else if (/^BEGIN:VCARD/i.test(trimmed)) {
    schemaType = 'vcard';
    schemaLabel = t('core.payload.schemas.vcard');
    fields = parseVCard(trimmed, t);
  } else if (/^MECARD:/i.test(trimmed)) {
    schemaType = 'mecard';
    schemaLabel = t('core.payload.schemas.mecard');
    fields = trimmed
      .slice(7)
      .split(';')
      .filter(Boolean)
      .map((pair) => {
        const idx = pair.indexOf(':');
        return { label: pair.slice(0, idx), value: pair.slice(idx + 1) };
      });
  } else if (/^otpauth:\/\//i.test(trimmed)) {
    schemaType = 'otpauth';
    schemaLabel = t('core.payload.schemas.otpauth');
    try {
      const u = new URL(trimmed);
      fields = [
        { label: t('core.payload.fields.otpType'), value: u.hostname.toUpperCase() },
        { label: t('core.payload.fields.otpLabel'), value: decodeURIComponent(u.pathname.slice(1)) },
        { label: t('core.payload.fields.otpIssuer'), value: u.searchParams.get('issuer') ?? t('core.payload.fields.otpNotSpecified') },
        { label: t('core.payload.fields.otpAlgo'), value: u.searchParams.get('algorithm') ?? 'SHA1' },
        { label: t('core.payload.fields.otpDigits'), value: u.searchParams.get('digits') ?? '6' },
      ];
      if (u.searchParams.has('secret')) {
        findings.push({
          severity: 'warning',
          code: 'OTP_SECRET',
          title: t('core.payload.findings.otpSecretTitle'),
          detail: t('core.payload.findings.otpSecretDetail'),
        });
      }
    } catch {
      fields = [];
    }
  } else if (/^mailto:/i.test(trimmed)) {
    schemaType = 'mailto';
    schemaLabel = t('core.payload.schemas.mailto');
    try {
      const u = new URL(trimmed);
      fields = [{ label: t('core.payload.fields.mailtoTo'), value: u.pathname }];
      u.searchParams.forEach((v, k) => fields.push({ label: k, value: v }));
    } catch {
      fields = [{ label: 'URI', value: trimmed }];
    }
  } else if (/^tel:/i.test(trimmed)) {
    schemaType = 'tel';
    schemaLabel = t('core.payload.schemas.tel');
    fields = [{ label: t('core.payload.fields.telNumber'), value: trimmed.slice(4) }];
  } else if (/^smsto?:/i.test(trimmed)) {
    schemaType = 'sms';
    schemaLabel = t('core.payload.schemas.sms');
    fields = [{ label: t('core.payload.fields.smsBody'), value: trimmed }];
  } else if (/^geo:/i.test(trimmed)) {
    schemaType = 'geo';
    schemaLabel = t('core.payload.schemas.geo');
    const coords = trimmed.slice(4).split('?')[0].split(',');
    fields = [
      { label: t('core.payload.fields.geoLat'), value: coords[0] ?? '' },
      { label: t('core.payload.fields.geoLng'), value: coords[1] ?? '' },
    ];
  } else if (/^(javascript|data|vbscript):/i.test(trimmed)) {
    schemaType = 'url';
    schemaLabel = t('core.payload.schemas.dangerousScheme');
    findings.push({
      severity: 'danger',
      code: 'DANGEROUS_SCHEME',
      title: t('core.payload.findings.dangerousSchemeTitle'),
      detail: t('core.payload.findings.dangerousSchemeDetail'),
    });
  } else if (/^https?:\/\//i.test(trimmed)) {
    schemaType = 'url';
    schemaLabel = t('core.payload.schemas.url');
    try {
      const u = new URL(trimmed);
      fields = [
        { label: t('core.payload.fields.urlProtocol'), value: u.protocol.replace(':', '') },
        { label: t('core.payload.fields.urlHost'), value: u.hostname },
        { label: t('core.payload.fields.urlPath'), value: u.pathname || '/' },
      ];
      if (u.port) fields.push({ label: t('core.payload.fields.urlPort'), value: u.port });
      if (u.search) fields.push({ label: t('core.payload.fields.urlQuery'), value: u.search });
      if (u.hash) fields.push({ label: t('core.payload.fields.urlHash'), value: u.hash });

      if (u.protocol === 'http:') {
        findings.push({
          severity: 'warning',
          code: 'HTTP_PLAINTEXT',
          title: t('core.payload.findings.httpTitle'),
          detail: t('core.payload.findings.httpDetail'),
        });
      }
      if (u.hostname.includes('xn--')) {
        findings.push({
          severity: 'warning',
          code: 'PUNYCODE_IDN',
          title: t('core.payload.findings.punycodeTitle'),
          detail: t('core.payload.findings.punycodeDetail', { host: u.hostname }),
        });
      }
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(u.hostname) || u.hostname.startsWith('[')) {
        findings.push({
          severity: 'warning',
          code: 'IP_HOST',
          title: t('core.payload.findings.ipHostTitle'),
          detail: t('core.payload.findings.ipHostDetail'),
        });
      }
      if (u.username || u.password) {
        findings.push({
          severity: 'danger',
          code: 'USERINFO_URL',
          title: t('core.payload.findings.userinfoTitle'),
          detail: t('core.payload.findings.userinfoDetail'),
        });
      }
      if (SHORTENER_HOSTS.has(u.hostname.toLowerCase())) {
        findings.push({
          severity: 'warning',
          code: 'URL_SHORTENER',
          title: t('core.payload.findings.shortenerTitle'),
          detail: t('core.payload.findings.shortenerDetail'),
        });
      }
      if (/(redirect|url|next|goto|return)=https?/i.test(u.search)) {
        findings.push({
          severity: 'warning',
          code: 'OPEN_REDIRECT_PARAM',
          title: t('core.payload.findings.openRedirectTitle'),
          detail: t('core.payload.findings.openRedirectDetail'),
        });
      }
    } catch {
      fields = [{ label: 'URL', value: trimmed }];
    }
  }

  if (findings.length === 0) {
    findings.push({
      severity: 'info',
      code: 'NO_ISSUES',
      title: t('core.payload.findings.noIssuesTitle'),
      detail: t('core.payload.findings.noIssuesDetail'),
    });
  }

  return {
    schemaType,
    schemaLabel,
    fields,
    findings,
    specialChars,
    byteLengthUtf8: new TextEncoder().encode(text).length,
    charLength: text.length,
    hasBom,
    lineEnding,
  };
}

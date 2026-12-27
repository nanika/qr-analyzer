import type { DecodedSegment, PayloadAnalysis, PayloadSchemaType, SecurityFinding } from '../types';

const SHORTENER_HOSTS = new Set([
  'bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd', 'buff.ly', 'rebrand.ly',
  'cutt.ly', 'shorturl.at', 'x.gd', 'tiny.cc', 'rb.gy',
]);

const SPECIAL_CHARS: Record<number, { name: string; category: PayloadAnalysis['specialChars'][0]['category'] }> = {
  0x0000: { name: 'NUL (Null)', category: 'control' },
  0x0007: { name: 'BEL (Bell)', category: 'control' },
  0x0008: { name: 'BS (Backspace)', category: 'control' },
  0x001b: { name: 'ESC (Escape)', category: 'control' },
  0x001d: { name: 'GS (Group Separator / FNC1)', category: 'control' },
  0x007f: { name: 'DEL (Delete)', category: 'control' },
  0x00a0: { name: 'NBSP (ノーブレークスペース)', category: 'whitespace' },
  0x200b: { name: 'ZWSP (ゼロ幅スペース)', category: 'invisible' },
  0x200c: { name: 'ZWNJ (ゼロ幅非接合子)', category: 'invisible' },
  0x200d: { name: 'ZWJ (ゼロ幅接合子)', category: 'invisible' },
  0x202a: { name: 'LRE (双方向制御)', category: 'bidi' },
  0x202b: { name: 'RLE (双方向制御)', category: 'bidi' },
  0x202c: { name: 'PDF (双方向制御)', category: 'bidi' },
  0x202d: { name: 'LRO (双方向上書き)', category: 'bidi' },
  0x202e: { name: 'RLO (右から左への上書き)', category: 'bidi' },
  0x2066: { name: 'LRI (双方向分離)', category: 'bidi' },
  0x2067: { name: 'RLI (双方向分離)', category: 'bidi' },
  0x2069: { name: 'PDI (双方向分離終了)', category: 'bidi' },
  0xfeff: { name: 'BOM / ZWNBSP', category: 'bom' },
};

function unescapeWifi(s: string): string {
  return s.replace(/\\([\\;,:])/g, '$1');
}

function parseWifi(text: string): Array<{ label: string; value: string }> {
  const body = text.slice(5);
  const fields: Array<{ label: string; value: string }> = [];
  const regex = /([TSPH]):((?:\\.|[^;])*);/g;
  let match: RegExpExecArray | null;
  const labels: Record<string, string> = {
    T: '暗号化方式',
    S: 'SSID (ネットワーク名)',
    P: 'パスワード',
    H: 'ステルス SSID',
  };
  while ((match = regex.exec(body)) !== null) {
    fields.push({ label: labels[match[1]] ?? match[1], value: unescapeWifi(match[2]) });
  }
  return fields;
}

function parseVCard(text: string): Array<{ label: string; value: string }> {
  const lines = text.split(/\r?\n/);
  const map: Record<string, string> = {
    FN: '氏名',
    N: '姓名要素',
    ORG: '組織',
    TITLE: '役職',
    TEL: '電話番号',
    EMAIL: 'メール',
    URL: 'URL',
    ADR: '住所',
    NOTE: 'メモ',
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

export function analyzePayload(text: string, segments: DecodedSegment[]): PayloadAnalysis {
  const findings: SecurityFinding[] = [];
  const specialChars: PayloadAnalysis['specialChars'] = [];

  // Inspect special / invisible / control characters
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (SPECIAL_CHARS[code]) {
      const info = SPECIAL_CHARS[code];
      specialChars.push({
        index: i,
        codePoint: `U+${code.toString(16).toUpperCase().padStart(4, '0')}`,
        name: info.name,
        category: info.category,
      });
    } else if (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) {
      specialChars.push({
        index: i,
        codePoint: `U+${code.toString(16).toUpperCase().padStart(4, '0')}`,
        name: '制御文字',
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
      title: '双方向制御文字を検出',
      detail: '表示上のテキスト順を入れ替えてURLや拡張子を偽装する攻撃に使われる文字が含まれています。',
    });
  }
  if (specialChars.some((c) => c.category === 'invisible')) {
    findings.push({
      severity: 'warning',
      code: 'INVISIBLE_CHAR',
      title: '不可視文字（ゼロ幅文字等）を検出',
      detail: '目に見えない Unicode 文字が含まれており、URL検証回避や識別タグの可能性があります。',
    });
  }
  if (specialChars.some((c) => c.category === 'control')) {
    findings.push({
      severity: 'info',
      code: 'CONTROL_CHAR',
      title: '制御文字を検出',
      detail: 'GS (0x1D) などの制御コードが含まれています（GS1バーコード等では正常な区切り文字）。',
    });
  }

  // Schema detection
  const trimmed = text.trim();
  const hasFnc1 = segments.some((s) => s.mode === 'fnc1First' || s.mode === 'fnc1Second');
  let schemaType: PayloadSchemaType = 'text';
  let schemaLabel = 'プレーンテキスト';
  let fields: Array<{ label: string; value: string }> = [];

  if (hasFnc1) {
    schemaType = 'gs1';
    schemaLabel = 'GS1 / FNC1 識別コード';
    fields = [{ label: 'データ本体', value: trimmed.replace(/\x1d/g, '<GS>') }];
  } else if (/^WIFI:/i.test(trimmed)) {
    schemaType = 'wifi';
    schemaLabel = 'Wi-Fi 接続設定';
    fields = parseWifi(trimmed);
    const enc = fields.find((f) => f.label === '暗号化方式')?.value.toUpperCase();
    if (enc === 'WEP' || enc === 'NOPASS') {
      findings.push({
        severity: 'warning',
        code: 'WEAK_WIFI',
        title: `Wi-Fi暗号化が弱い / なし (${enc})`,
        detail: '通信が傍受されるリスクがあります。信頼できるネットワークか確認してください。',
      });
    }
  } else if (/^BEGIN:VCARD/i.test(trimmed)) {
    schemaType = 'vcard';
    schemaLabel = 'vCard 連絡先';
    fields = parseVCard(trimmed);
  } else if (/^MECARD:/i.test(trimmed)) {
    schemaType = 'mecard';
    schemaLabel = 'MeCard 連絡先';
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
    schemaLabel = 'ワンタイムパスワード (OTP / 2FA)';
    try {
      const u = new URL(trimmed);
      fields = [
        { label: '種別', value: u.hostname.toUpperCase() },
        { label: 'ラベル', value: decodeURIComponent(u.pathname.slice(1)) },
        { label: 'Issuer', value: u.searchParams.get('issuer') ?? '(未指定)' },
        { label: 'アルゴリズム', value: u.searchParams.get('algorithm') ?? 'SHA1' },
        { label: '桁数', value: u.searchParams.get('digits') ?? '6' },
      ];
      if (u.searchParams.has('secret')) {
        findings.push({
          severity: 'warning',
          code: 'OTP_SECRET',
          title: '2段階認証シークレットを含みます',
          detail: '第三者に共有しないでください。このQRから同一のOTPを生成できます。',
        });
      }
    } catch {
      fields = [];
    }
  } else if (/^mailto:/i.test(trimmed)) {
    schemaType = 'mailto';
    schemaLabel = 'メール送信 (mailto)';
    try {
      const u = new URL(trimmed);
      fields = [{ label: '宛先', value: u.pathname }];
      u.searchParams.forEach((v, k) => fields.push({ label: k, value: v }));
    } catch {
      fields = [{ label: 'URI', value: trimmed }];
    }
  } else if (/^tel:/i.test(trimmed)) {
    schemaType = 'tel';
    schemaLabel = '電話番号 (tel)';
    fields = [{ label: '番号', value: trimmed.slice(4) }];
  } else if (/^smsto?:/i.test(trimmed)) {
    schemaType = 'sms';
    schemaLabel = 'SMS 送信';
    fields = [{ label: '内容', value: trimmed }];
  } else if (/^geo:/i.test(trimmed)) {
    schemaType = 'geo';
    schemaLabel = '地理座標 (geo)';
    const coords = trimmed.slice(4).split('?')[0].split(',');
    fields = [
      { label: '緯度', value: coords[0] ?? '' },
      { label: '経度', value: coords[1] ?? '' },
    ];
  } else if (/^(javascript|data|vbscript):/i.test(trimmed)) {
    schemaType = 'url';
    schemaLabel = '危険なURIスキーム';
    findings.push({
      severity: 'danger',
      code: 'DANGEROUS_SCHEME',
      title: '危険なスキームを検出',
      detail: 'スクリプト実行や埋め込みデータを引き起こす URI スキームです。絶対に開かないでください。',
    });
  } else if (/^https?:\/\//i.test(trimmed)) {
    schemaType = 'url';
    schemaLabel = 'Web URL';
    try {
      const u = new URL(trimmed);
      fields = [
        { label: 'プロトコル', value: u.protocol.replace(':', '') },
        { label: 'ホスト名', value: u.hostname },
        { label: 'パス', value: u.pathname || '/' },
      ];
      if (u.port) fields.push({ label: 'ポート', value: u.port });
      if (u.search) fields.push({ label: 'クエリ', value: u.search });
      if (u.hash) fields.push({ label: 'フラグメント', value: u.hash });

      if (u.protocol === 'http:') {
        findings.push({
          severity: 'warning',
          code: 'HTTP_PLAINTEXT',
          title: '暗号化されていない HTTP URL',
          detail: 'HTTPS ではないため通信の盗聴・改ざんの可能性があります。',
        });
      }
      if (u.hostname.includes('xn--')) {
        findings.push({
          severity: 'warning',
          code: 'PUNYCODE_IDN',
          title: 'Punycode (国際化ドメイン) を検出',
          detail: `実ホスト名 "${u.hostname}" はホモグラフ攻撃（似た文字による偽装）に注意が必要です。`,
        });
      }
      if (/^\d{1,3}(\.\d{1,3}){3}$/.test(u.hostname) || u.hostname.startsWith('[')) {
        findings.push({
          severity: 'warning',
          code: 'IP_HOST',
          title: 'IPアドレス直指定のURL',
          detail: '通常の正規サイトではなく、フィッシングや内部ネットワーク誘導に利用されることがあります。',
        });
      }
      if (u.username || u.password) {
        findings.push({
          severity: 'danger',
          code: 'USERINFO_URL',
          title: 'URLにユーザー情報 (@) を含みます',
          detail: '"@" の前を正規ドメインに見せかけて実際の接続先を隠す手法に注意してください。',
        });
      }
      if (SHORTENER_HOSTS.has(u.hostname.toLowerCase())) {
        findings.push({
          severity: 'warning',
          code: 'URL_SHORTENER',
          title: '短縮URLサービスを検出',
          detail: '最終的なリダイレクト先を事前に確認することをおすすめします。',
        });
      }
      if (/(redirect|url|next|goto|return)=https?/i.test(u.search)) {
        findings.push({
          severity: 'warning',
          code: 'OPEN_REDIRECT_PARAM',
          title: 'リダイレクトパラメータを検出',
          detail: 'クエリ文字列内に別のURLが埋め込まれています。',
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
      title: '既知の危険パターンは検出されませんでした',
      detail: 'URLスキーム、Punycode、不可視文字、双方向制御文字の自動チェックを通過しました。',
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

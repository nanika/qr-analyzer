# QR Deep Inspector

カメラ撮影および画像指定から QR コード（ISO/IEC 18004 Model 2, V1–V40）を読み取り、**ドットパターン 3値解析（白 / 黒 / 不明瞭）〜機能構造〜BCH/Reed-Solomon 誤り訂正〜データ形式〜セキュリティ検査**まで可視化する Web アプリ（PWA）です。

すべての画像処理・解析はブラウザ内で完結し、画像やデコード内容は外部へ送信されません。

## 主な機能

- **多様な入力方法**
  - カメラ撮影（ガイド枠・背面/前面切替・リアルタイム鮮鋭度表示）
  - 画像ファイル選択（PNG / JPEG / WebP）
  - ドラッグ & ドロップ、クリップボード貼り付け（`Ctrl+V` / `Cmd+V`）
  - 内蔵サンプル 8種（標準 URL、ロゴ被り・損傷、マルチモード混在、V7 高密度、Wi-Fi、注意 URL、白黒反転 + 影ムラ、かすれ・ノイズ実験用）
- **ドットパターン 3値解析 & 品質診断**
  - ホモグラフィ射影変換 + セル中央加重サンプリングで各モジュールの輝度・セル内分散・エッジ滲み・信頼度を算出
  - 「白 / 黒 / 不明瞭」の 3値分類と、閾値マージン・許容分散 σ・局所適応比率のリアルタイム調整スライダー
  - 輝度ヒストグラム、クワイエットゾーン測定、ISO/IEC 15415 風の簡易品質グレード（A–F）、機能領域別の損傷内訳
- **インタラクティブ マトリクスビューア**
  - ズーム / パン操作、ホバー座標詳細（輝度・分散・信頼度・領域・マスク・所属コードワード）
  - 8 レイヤー切替（3値ドット / 機能領域 / RS訂正 Diff / 信頼度 / マスク解除後 / マスクのみ / 補正済元画像 / 元画像・検出枠）
  - `Raw Hex` タブとのコードワード双方向ハイライト、PNG 画像保存、JSON レポート出力
- **ISO/IEC 18004 構造分解 & 誤り訂正可視化**
  - Format Info BCH(15,5) / Version Info BCH(18,6) の Copy A/B 検証と修復
  - マスクパターン 0–7 のプレビュー & ルール 1–4 ペナルティスコア比較
  - $\mathrm{GF}(2^8)$ (`0x11D`) 上の Reed-Solomon 復号詳細（シンドローム・誤り位置・誤り値・Group 1/2 ブロック分割）
  - **イレイジャ（消失）復号シミュレーション**: 不明瞭ドットを含むコードワードを消失扱いにして RS 復号を試行
  - マルチモード分解（数字 / 英数字 / バイト / 漢字 / ECI / 構造的連結 / FNC1 / 終端）、パディング(`0xEC`/`0x11`)検証、文字コード比較（UTF-8 / Shift_JIS / ISO-8859-1 / Windows-1252 / EUC-JP）
- **ペイロード構造化 & セキュリティ検査**
  - URL / Wi-Fi / vCard / MeCard / mailto / tel / SMS / geo / OTP / GS1 の自動判別・展開
  - HTTP平文、Punycode (IDN)、IP直指定、ユーザー情報(`@`)、短縮URL、リダイレクトパラメータ、不可視ゼロ幅文字、双方向制御文字、弱いWi-Fi暗号等の自動警告

## 技術スタック

- React 19 + TypeScript + Vite 8
- Vanilla CSS + HTML5 Canvas API
- Vitest（ISO/IEC 18004 コア単体テスト）
- PWA（Web App Manifest + Service Worker）
- `jsQR`（極端な歪み・反転時の角点ロック補助） / `lucide-react`

## セットアップ・実行

```bash
npm install
npm run dev
```

ビルド・テスト・リント:

```bash
npx vitest run
npm run build
npm run lint
```

## ディレクトリ構成

```text
src/
├── core/
│   ├── image/        # グレースケール・適応二値化・Finder検出・ホモグラフィ・サンプリング
│   ├── qr/           # ISO 18004テーブル・RS(GF(2^8))・BCH・マスク・ビットストリーム・エンコーダ
│   ├── analyze/      # ISO 15415風品質診断・ペイロード構造化/セキュリティ検査
│   ├── __tests__/    # 単体テスト (Vitest)
│   ├── analyze.ts    # 解析パイプライン・即時再分類・イレイジャシミュレーション
│   ├── samples.ts    # 内蔵テストサンプル生成
│   └── types.ts      # 解析結果・中間データ型定義
├── components/
│   ├── CameraModal.tsx
│   ├── MatrixCanvas.tsx
│   └── tabs/         # Overview / DotQuality / Segments / RS / Mask / RawHex
├── App.tsx
├── index.css
└── main.tsx
```

## 今後の拡張予定

- Micro QR / rMQR / Model 1 対応
- Web Worker 化による高解像度画像の非同期解析
- QRコード生成・編集モード

# Sumi Viewer

コミック / PDF リーダー兼 MCOMIC コンテナエディター。

[简体中文](README.md) · [English](README.en.md) · **日本語** · [ヘルプ](https://reuben-sun.github.io/Sumi-Viewer/ja/help.html) · [プライバシー](https://reuben-sun.github.io/Sumi-Viewer/ja/privacy.html) · [ポスター](docs/posters/ja) · [MIT ライセンス](LICENSE)

[![概要](docs/posters/thumb/ja/01-hero.webp)](docs/posters/ja/01-hero.png)

## なぜこれを使うのか

### 1. 本棚ごと、読める 1 つのファイルに

CBZ・PDF・ばらばらの画像フォルダーは、取り込み時に **MCOMIC** へ。1 つのファイルに全ページ・表紙・作者・タグが
入ります。画像は既定で WebP q92、白黒ページは可逆のほうが小さければそちらで保存します。ファイルはご自身の
フォルダーに置いたままで、Sumi は索引を作るだけ——Finder でもエクスプローラーでも、他のアプリでも開けます。

### 2. 整理の軸はタグ、そしてタグはファイルの中に

ファイルに書き込まれるのはタグだけで、しかも「ファイルに書き戻す」を選んだときだけです。MCOMIC は自身の
`meta.tags` に（追記のみの高速保存）、その他の形式は同じフォルダーの `<ファイル名>.sumi.json` に書き、元ファイルは
1 バイトも変えません。別の端末へ移しても、再インストールしても、索引を失っても、タグはファイルと一緒に戻ってきます。
ライブラリはシリーズでまとめ、評価で絞り込み、サイドバーでフォルダーごとの冊数が分かるので、数千冊でも目当ての
1 冊にたどり着けます。

### 3. 速いのは、先に読むべきページを読んでいるから

ページ送りの白い閃きは読書体験を最も損なうもので、原因はいつも同じ——新しいページのデコードが終わらないうちに
古いページが消えている。Sumi は**先読みのダブルバッファ**を使います。次の 1〜2 ページを先にデコードしておき、
ページ送りでは新旧のページを同一フレームで差し替えます。ジャンプ時は目標ページのデコードが終わるまで古いページを
出したままにします。結果として、通常のページ送りは遅延も白フレームもゼロ、プログレスバーをドラッグしても
読み込み表示がちらつきません。

見開き表示は 2 枚の画像を並べるだけではありません。レイアウトから対になるページを計算し、間にごく淡い背表紙の
陰影を入れます。2 つのウィンドウを貼り合わせたのではなく、1 冊の本を開いたように見えます。

### 4. 編集でファイル全体を書き直さない

1 ページ変えるために 800 MB の本を書き直すのはよくある作りで、書き込み中に電源が落ちてファイルが壊れる典型でも
あります。Sumi の保存は**高速保存**です。新しいデータを末尾に追記して `fdatasync`、もう一方のヘッダースロットを
書いて `fdatasync`。どの瞬間に電源が落ちても、直前の完全なバージョンに戻せます。追記が溜まるとステータスバーが
「整理可能」と知らせ、押したときに初めてファイルを書き直して軽くします。

画像を差し替えても**ページ ID は変わりません**。しおりも読書の進捗も、読んでいた位置もそのまま残ります。

### 5. OS の側で、そのままプレビューできる

macOS には Quick Look のサムネイル拡張が入ります。Finder に表紙が出て、スペースキーで中身を確認できます。
Windows にはエクスプローラーのサムネイル・プレビューウィンドウ・プロパティハンドラーが付き、右クリックで表紙と
ページ数、作者が分かります。スマートフォンでは何も入れずに、OS の「アプリで開く」から Sumi を選べば本棚に入ります。

### 6. 1 つのファイルを、3 つの画面で

Mac・Windows・Android が同じ `.mcomic` を読みます。UI も同じひとつです。スマートフォンでは取り込みを「＋」に
畳み、タグバーは 1 行だけ。タブレットは複数列、デスクトップはサイドバーを広げます。1 台で整理して、コピーして、
次の端末で続きから。

サーバーもアカウントもありません。外部に接続せず、収集も自動更新もプッシュ通知もありません。設定のプライバシー
説明には、データの保存場所と各権限の用途を項目ごとに記しています。

## 機能

| | |
|---|---|
| <a href="docs/posters/ja/02-reader.png"><img src="docs/posters/thumb/ja/02-reader.webp" alt="読書" width="320"></a> | **読書**<br>単ページ / 見開き / 縦スクロール、右→左の漫画方向を自動判別、幅合わせとページ全体。しおりと進捗はページ ID で記録するため、並べ替えや画像の差し替え後も有効です。巻の終わりには「読了 · 次の巻」カードが出て、もう一度ページを送ると開きます。 |
| <a href="docs/posters/ja/03-library.png"><img src="docs/posters/thumb/ja/03-library.webp" alt="ライブラリ" width="320"></a> | **ライブラリ**<br>監視フォルダーは自動で再スキャン。移動や名前の変更もサイズと指紋で見つけ直します。シリーズは巻号順にまとまり、星 1〜5 の評価は絞り込みと並べ替えに対応。フォルダーごとの冊数もサイドバーに出ます。 |
| <a href="docs/posters/ja/04-editor.png"><img src="docs/posters/thumb/ja/04-editor.webp" alt="編集" width="320"></a> | **MCOMIC の編集**<br>ドラッグでの並べ替え、挿入、差し替え、削除、表紙の設定、ページ順の反転はすべて取り消せます。読み込み時に変換：CBZ / PDF / 画像フォルダーは WebP q92 に、白黒ページは可逆と非可逆の小さい方を保存。CBZ や画像フォルダーへの書き出しも可能です。 |
| <a href="docs/posters/ja/05-dark.png"><img src="docs/posters/thumb/ja/05-dark.webp" alt="ダーク" width="320"></a> | **ダークモード**<br>システムの外観に合わせて、リーダーとライブラリが一緒に切り替わります。 |

| | |
|---|---|
| <a href="docs/posters/ja/06-language.png"><img src="docs/posters/thumb/ja/06-language.webp" alt="3 言語" width="320"></a> | **3 言語の画面**<br>简体中文 / English / 日本語。既定ではシステムの言語に従います。画面・macOS のメニューバー・ヘルプも一緒に切り替わり、選択は保存されます。 |
| <a href="docs/posters/ja/07-preview.png"><img src="docs/posters/thumb/ja/07-preview.webp" alt="OS のプレビュー" width="320"></a> | **OS のプレビュー**<br>表紙と最初の数ページはファイルの中に。macOS は Quick Look のサムネイル拡張、Windows はエクスプローラーのサムネイル・プレビューウィンドウ・プロパティハンドラーで、アプリを開かずに分かります。 |

## 対応プラットフォーム

- **デスクトップ**（macOS / Windows、Electron）：ライブラリ、リーダー、MCOMIC エディター。Windows では
  エクスプローラーのサムネイル・プレビューウィンドウ・プロパティハンドラー、macOS では Quick Look の
  サムネイル拡張が付きます。
- **Android**（Capacitor）：本棚、続きから読む、LAN 内の SMB 読み込み、パターンロック。
- **iPadOS**：今後対応。同じ Web UI を再利用します。

フォーマット仕様は [`temp/comic-format-design.md`](temp/comic-format-design.md)、開発計画は [`docs/PLAN.md`](docs/PLAN.md)。

## 設計上の判断

このアプリの形は、いくつかの意図的な選択から来ています。

| 判断 | 理由 |
|---|---|
| コアライブラリは Rust ではなく TypeScript | 3 つのターゲット（Electron / Capacitor / CLI）で同じ読み書きコードを共有するため。Rust はネイティブ必須のシェル拡張と Quick Look に限定 |
| ファイルは元の場所、索引だけを作る | 本をアプリが「取り込む」べきではない。アプリや端末を変えても移行作業が要らない |
| 保存は追記で、書き直さない | 停電に強く、保存がほぼ一瞬。代わりにファイルが太るので「整理」で任意に回収 |
| 差し替えてもページ ID を保つ | しおりと進捗は読書体験の一部で、1 ページの修正で失うべきではない |
| 単語表を共有パッケージ（`@sumi/i18n`）に置く | デスクトップ・モバイル・メニューが同じ表を使うので、同じ文が 2 通りに訳されない。3 つの辞書のキーとプレースホルダーの一致をテストで検証 |
| 自動更新を入れない | 自動更新は唯一こちらから外部に出ていくもの。自分でダウンロードしてもらう方が良い |

実装の詳細（バイナリ配置、高速保存の 2 段階コミット、Android の SAF ランダム読み込み、シェル拡張の COM 登録点）は
下の「実装メモ」にあります。

## ドキュメントサイト

[reuben-sun.github.io/Sumi-Viewer](https://reuben-sun.github.io/Sumi-Viewer/)（GitHub Pages、`website/` ディレクトリ）：
3 言語のヘルプとプライバシー、そして[ポスターページ](https://reuben-sun.github.io/Sumi-Viewer/posters/ja/)。
アプリの「設定 → このアプリについて」は、界面の言語に合わせたページをシステムのブラウザーで開きます。

## 実装メモ

| 仕様 | 実装 |
|---|---|
| Rust `mcomic-core` | TypeScript `@sumi/core`。バイナリ配置は仕様にバイト単位で準拠（XXH3 は hash-wasm、zstd 伸長は fzstd、圧縮は Node 内蔵の zstd） |
| Fast Save §6.3 | ブロック追記 → fdatasync → もう一方のヘッダースロットを書く → fdatasync。クラッシュや途中書きは前のバージョンに戻る（テストあり） |
| 直前の保存を取り消す §6.4 | `Editor.undoLastSave()` が前のスロットの内容をより大きい seq で再コミット |
| Compact §4.2 | 一時ファイル → sync → rename。ページブロックはそのままコピー（再エンコードしない）、同一内容は重複排除 |
| 表紙 §3.7 | エディターが 512px 以下の WebP 表紙ブロックを生成。白黒ページは可逆と非可逆の小さい方 |
| 進捗 §8.3 | `page_id` をキーにするため、並べ替えや差し替え後も同じページを指す |
| 3 言語 | `@sumi/i18n` の 1 つの表をデスクトップ・モバイル・メニューで共有。キーが無い場合は中国語、繁体字は英語にフォールバック |
| テーマ | セマンティックトークン（`tokens.css`）でライト / ダーク / システムに追従。ネイティブのタイトルバーとメニューバーも同期 |
| Android の読み込み | SAF の永続権限で元ファイルを参照。ランダム読み込みは WebView のルート `/_sumi/read`（バイナリ、base64 不要） |
| Android の読書 | 没入型フルスクリーンと常時点灯。音量キーでページ送り（リーダー内のみ、`MainActivity.dispatchKeyEvent` から `@sumi/reader` の `externalNav` へ転送）。上下バーの高さは CSS 変数で、ステージがその分だけ譲る |
| ジャンプ / しおり / 連続送り | `@sumi/reader`：ページ番号をタップして入力（`parsePageInput` は `12`、`12/300`、全角、小数に対応し、範囲外は端に丸める）。しおりは `page_id` キー。左右の領域を 480ms 押し続けると 320ms ごとに送り、動かすか 2 本目の指で止まる |
| 読書時の明るさ | Android の `WindowManager.LayoutParams.screenBrightness`（-1 でシステム追従、0.05〜1 で固定）。リーダーを出ると元に戻る |
| タグの書き戻し | MCOMIC は `meta.tags`（高速追記）、CBZ/PDF は同じフォルダーの `<ファイル名>.sumi.json`。索引を失ってもサイドカーからタグを戻せる |
| アーカイブの自動変換 | ドロップした `.cbz` / `.zip` は現在の設定で `<名前>.mcomic` に変換し、元のアーカイブはそのまま。複数は 1 冊ずつ。`Shift` で変換を省略 |
| macOS のサムネイル | Swift の `QLThumbnailProvider` と Rust 静的ライブラリ（Windows 拡張のパーサーを C ABI で再利用）。Info.plist / entitlements は手書き、`scripts/build-quicklook.mjs` がビルド・署名・登録を 1 コマンドで行う |

## 今後

- iPadOS のファイルプラグインと Quick Look 拡張（このリポジトリのパーサーを再利用）
- パスワード暗号化（AEAD）、Trailer（SHA-256）、ThumbnailCache ブロック
- Android の `DocumentsProvider`
- アプリ内自動更新（任意、既定ではオフ）

## ポスター

2880×1800 の紹介画像 7 枚、3 言語ぶん。[`docs/posters/`](docs/posters) にあります。

```bash
node scripts/posters/make-demo-books.mjs   # 元のイラストからデモ用の本を作る
node scripts/posters/capture-shots.mjs     # 実際のアプリで各言語のウィンドウを撮る
node scripts/posters/render-posters.mjs    # ポスターを描画
```

文言は `scripts/posters/src/strings.js`、レイアウトは `scripts/posters/src/*.html`。
撮影したスクリーンショットは中間生成物（89 MB）で、gitignore 済みです。

---

# 開発とビルド

以下はこのリポジトリを変更する人向けです。使うだけなら
[Releases](https://github.com/Reuben-Sun/Sumi-Viewer/releases) からインストーラーを取得してください。

## リポジトリ構成

```
packages/core       @sumi/core     MCOMIC v1 の読み書き（純 TS、3 ターゲット共通）：2 つのヘッダースロット、XXH3、Fast Save、Compact、取り消し、CBZ、自然順
packages/reader     @sumi/reader   共有 React リーダー：単ページ / 見開き / 縦スクロール、RTL、ズーム、ジェスチャー、先読み LRU。MCOMIC / PDF(pdf.js) / CBZ
packages/i18n       @sumi/i18n     3 言語の文言と検索（デスクトップ・モバイル・メニューが同じ表を共有）
packages/cli        @sumi/cli      mcomic コマンド（info / verify / pack / unpack / compact / edit）
packages/shell-ext  Rust の COM DLL：Windows のサムネイル / プレビュー / プロパティ + macOS Quick Look 用 C ABI
apps/desktop        Electron デスクトップ版
apps/mobile         Capacitor モバイル版（Android、iOS は予約）
website             GitHub Pages：3 言語のヘルプとプライバシー、ポスターページ
scripts/posters     ポスターの撮影と描画スクリプト
```

## 開発環境

Node 22.12 以上（24 推奨）。

```bash
npm install
npm test                 # ユニットテスト
npm run typecheck

npm run dev:desktop      # Electron + Vite のホットリロード
npm run build:cli && npm run cli -- info some.mcomic

npm run dev:mobile       # ブラウザーでモバイル UI を確認（ファイルアクセスは Web にフォールバック）
```

E2E テストは実際のアプリを動かします（先にビルドが必要）。

```bash
npm run e2e              # 16 スイート：ライブラリ、読み込み、タグ書き戻し、評価、3 言語、メニュー、サイト、リーダーの境界、テーマ撮影、視覚監査
```

## macOS 版のビルド

```bash
npm run package:mac                  # → apps/desktop/release/SumiViewer-<ver>-mac-<arch>.dmg
npm run package:mac -- --arch arm64 # 1 アーキテクチャのみ
```

流れ：ビルド → electron-builder が `.app` を出力 → Quick Look 拡張をビルドして埋め込む（Rust 静的ライブラリ + Swift、
ユニバーサルバイナリ）→ 再署名 → DMG を作成 → マウントして項目ごとに検証（アーキテクチャ、拡張、署名、
Windows DLL を含まないこと、UTI 宣言）。

署名は既定で ad-hoc（ローカルでは使えるが、配布すると Gatekeeper に止められます）。配布する場合：

```bash
# 1) 公証の資格情報をキーチェーンに一度だけ保存（Apple ID のパスワードではなくアプリ用パスワード）
xcrun notarytool store-credentials sumi \
  --apple-id you@example.com --team-id TEAMID --password <app-specific-password>

# 2) 本体と拡張を同じ ID で署名
export CSC_NAME="Developer ID Application: 名前 (TEAMID)"

# 3) DMG 作成 → 公証を提出 → チケットをステープル
npm run package:mac -- --identity "$CSC_NAME" --notarize --notary-profile sumi
```

`--notarize` はまず ID を確認します。Developer ID 証明書が無ければ即座に終了し、無駄にビルドしません。

## Windows 版のビルド

```bash
npm run dist:win         # → apps/desktop/release/SumiViewer-Setup-<ver>-<arch>.exe
```

インストーラーは `.mcomic`（ProgID `MComic.Document`）、`.cbz`、`.pdf` の関連付けと、後述のシェル統合を登録します。
製品版では EV コード署名を設定してください（`CSC_LINK` / `CSC_KEY_PASSWORD`）。macOS でインストーラーを
クロスビルドするには先に `softwareupdate --install-rosetta` が必要です（makensis は x86 ツール）。

### Windows のシェル統合（サムネイル / プレビュー / プロパティ）

`packages/shell-ext` は Rust で書かれたインプロセス COM DLL で、3 つの COM クラスを登録します。

| インターフェース | 用途 | 登録先 |
|---|---|---|
| `IThumbnailProvider` | エクスプローラーの大アイコン / 特大アイコンでの表紙表示 | `ShellEx\{E357FCCD-A995-4576-B01F-234630154E96}` |
| `IPreviewHandler` | プレビューウィンドウに表紙 + 最初の 3 ページ + ページ数 | `ShellEx\{8895B1C6-B41F-4C1C-A562-0D564250836F}` |
| `IPropertyStore` | 「詳細」と検索からタイトル / 作者 / タグ / ページ数を読む | `ShellEx\{9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}` |

実装の要点：`IInitializeWithStream`（クラウドのプレースホルダー）と `IInitializeWithFile` の両方に対応。
サムネイルはヘッダーと表紙ブロックだけを読み、表紙が壊れていれば 0 ページ目に、それも駄目なら `E_FAIL` を返して
エクスプローラーの既定アイコンに任せます。暗号化ファイルは既定アイコン。可変のグローバル状態を持たないため、
`dllhost.exe` から複数スレッドで同時に呼ばれても安全です。

```bash
rustup target add x86_64-pc-windows-gnullvm aarch64-pc-windows-gnullvm
node scripts/build-shell-ext.mjs --both   # → apps/desktop/shell-ext/*.dll
cd packages/shell-ext/crate && cargo test  # TS コアが書いた実ファイルでのパーサーテスト
```

インストール後は「設定 → Windows 統合」から有効化・無効化・自己診断ができます。インストーラーは既定で
現在のユーザーに登録します（HKCU、管理者権限不要）。

## Android 版のビルド

JDK 21 と Android SDK（platform 37、build-tools）が必要です。

```bash
npm run build:android    # → apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
cd apps/mobile && npx cap open android   # Android Studio で開く
```

`JAVA_HOME` は JDK 21 である必要があります（Android Studio 同梱の JBR でも可：
`/Applications/Android Studio.app/Contents/jbr/Contents/Home`）。

実機へのインストール：

```bash
ADB=~/Library/Android/sdk/platform-tools/adb
$ADB install -r apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

vivo / OPPO などは開発者向けオプションで「USB 経由のインストール」を許可しないと
`INSTALL_FAILED_ABORTED: User rejected permissions` になります。

実機での WebView デバッグ（debug ビルド実行中）：

```bash
node scripts/android-eval.mjs "document.querySelector('.sumi-pageno')?.textContent"
node scripts/android-eval.mjs --json "({w: innerWidth, h: innerHeight})"
```

リリース署名（`keystore.properties` と keystore 本体はどちらもコミットしません）：

```bash
cd apps/mobile/android
keytool -genkeypair -v -keystore sumi-release.jks -alias sumi \
  -keyalg RSA -keysize 2048 -validity 10000
printf 'storeFile=sumi-release.jks\nstorePassword=***\nkeyAlias=sumi\nkeyPassword=***\n' > keystore.properties
./gradlew assembleRelease   # → apps/mobile/android/app/build/outputs/apk/release/app-release.apk
```

`keystore.properties` が無くても release タスクはコンパイルできます（未署名）。日々の `assembleDebug` は影響を
受けません。R8 は Capacitor プラグインを保持し（`proguard-rules.pro` のアノテーションベースの規則）、
release ビルドでの SAF 読み込みと大容量ファイルのランダム読み込みは実機で確認済みです。

## リリース

`v*` タグを push すると GitHub Actions（`.github/workflows/release.yml`）がビルドして Release に公開します。

```bash
npm run release -- 0.4.1 --push      # バージョン更新 → コミット → タグ → push
```

- `scripts/release.mjs` はすべてのワークスペースの `package.json`、`package-lock.json`、Rust の `Cargo.toml` /
  `Cargo.lock`、Android の `versionName` / `versionCode`（自動 +1）をまとめて更新します。作業ツリーがきれいで
  `main` にいること、リモートに遅れていないことが条件です。`--push` を付けなければローカルでのコミットとタグ
  だけなので、先に確認できます。
- 生成物：macOS の DMG 2 つ（arm64 / x64、Quick Look 拡張入り）、Windows のインストーラー 2 つ（x64 / arm64、
  シェル拡張入り）、署名設定時の Android APK、そして `SHA256SUMS.txt`。リリースノートは前のタグ以降の
  コミットから自動生成されます。
- バージョンに `-` を含めると（例 `0.5.0-beta.1`）プレリリースになります。
- 本番前に確認したいとき：Actions → release → Run workflow で `publish` を false にしてビルドのみ。
- 全体で約 10 分、Windows が最も遅いです。

**Android の署名**：CI が署名済み APK を生成・公開するのは、リポジトリに次の 4 つの Secrets
（Settings → Secrets and variables → Actions）が設定されている場合だけです。無い場合はデバッグビルドを保存する
だけで公開しません。CI のデバッグ署名は毎回変わるため、ユーザーが上書き更新できなくなるからです。

| Secret | 内容 |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | keystore を base64 にしたもの：`base64 -i sumi-release.jks \| pbcopy` |
| `ANDROID_KEYSTORE_PASSWORD` | keystore のパスワード |
| `ANDROID_KEY_ALIAS` | キーのエイリアス |
| `ANDROID_KEY_PASSWORD` | キーのパスワード（keystore と同じなら省略可） |

ローカルの `keystore.properties` と同じ keystore を使う必要があります。そうでないと、旧バージョンを入れて
いる人が更新できません。

## ライセンス

本プロジェクトは [MIT ライセンス](LICENSE) で公開しています。商用を含め、自由に使用・改変・再配布できます。
著作権表示を残してください。

同梱する第三者コンポーネントはそれぞれのライセンスに従います。

| コンポーネント | 用途 | ライセンス |
|---|---|---|
| [pdf.js](https://mozilla.github.io/pdf.js/) | PDF の描画 | Apache-2.0 |
| [jcifs-ng](https://github.com/AgNO3/jcifs-ng) | Android の SMB | LGPL-2.1 |
| [Electron](https://www.electronjs.org/) / [Capacitor](https://capacitorjs.com/) | デスクトップと Android のシェル | MIT |

MCOMIC 形式そのものは Sumi が定義し、読み書きします。仕様は
[`temp/comic-format-design.md`](temp/comic-format-design.md) にあります。

連絡先：[2824016820@qq.com](mailto:2824016820@qq.com)

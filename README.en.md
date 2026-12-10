# Sumi Viewer

A comic / PDF reader and MCOMIC container editor.

[简体中文](README.md) · **English** · [日本語](README.ja.md) · [Help](https://reuben-sun.github.io/Sumi-Viewer/en/help.html) · [Privacy](https://reuben-sun.github.io/Sumi-Viewer/en/privacy.html) · [Posters](docs/posters/en) · [MIT License](LICENSE)

[![Overview](docs/posters/thumb/en/01-hero.webp)](docs/posters/en/01-hero.png)

## Why it exists

### 1. A whole shelf in one file that can be read

CBZ, PDF and loose image folders are packed into **MCOMIC** on import: one file holding every page, the cover,
the author and the tags. Images become WebP q92 by default, and black-and-white pages are kept lossless when that
comes out smaller. The file stays in your own folder and Sumi only builds an index — Finder, Explorer or any
other app can still open it.

### 2. Organising runs on tags, and tags live inside the file

Tags are the only thing ever written into a file, and only when you ask for "Write back": MCOMIC stores them in its
own `meta.tags` (a fast append), other formats get a `<name>.sumi.json` next to the file, and the original is
untouched byte for byte. Change machine, reinstall, lose the index, and the tags come back with the file.
The library groups by series, filters by rating and shows how many books each folder holds, so the one you want is
still findable among thousands.

### 3. Fast because the right pages are decoded ahead

A white flash between pages is the single most disruptive thing in a reader, and its cause is always the same:
the new page is not decoded yet while the old one is already gone. Sumi uses a **predecoded double buffer** —
the next page or two are decoded in advance, so on a page turn the old and new page swap within one frame.
When you jump, the old page stays up until the target is decoded. The result is zero delay and zero white frames
on ordinary page turns, and no spinner flashing when you drag the progress bar.

Spread mode does not simply place two images side by side: facing pages are calculated from the layout, with a
faint spine shadow between them, so it reads as one book lying open rather than two windows glued together.

### 4. Editing does not rewrite the whole file

Rewriting an 800 MB book to change one page is common, and it is exactly how a file gets destroyed by a power cut
halfway through. Saving in Sumi is a **fast save**: new data is appended, `fdatasync`, then the other header slot is
written, `fdatasync`. At any instant a power loss can fall back to the previous complete version. When the appended
history piles up, the status bar offers to "Compact", which is when the file is actually rewritten and slimmed.

Replacing an image **keeps the page ID**, so your bookmarks, reading progress and reading position all survive.

### 5. The system already previews it

macOS ships a Quick Look thumbnail extension: the cover shows up in Finder and the space bar previews it. Windows
gets an Explorer thumbnail handler, a preview pane and a property handler, so a right click shows the cover, the page
count and the author. On a phone there is nothing to install — pick Sumi from the system's "Open with" and the book
lands on the shelf.

### 6. One file, three screens

Mac, Windows and Android read the same `.mcomic`, and they share one interface: on a phone importing folds into a
single "+" and the tag bar keeps to one row, the tablet goes multi-column, the desktop spreads out its sidebar.
Organise it on one device, copy it over, keep reading on the next.

No server and no account: nothing online, nothing collected, no auto-update, no push. The privacy notice in the
settings lists every data location and the purpose of each permission.

## Features

| | |
|---|---|
| <a href="docs/posters/en/02-reader.png"><img src="docs/posters/thumb/en/02-reader.webp" alt="Reading" width="320"></a> | **Reading**<br>Single, spread and webtoon modes, with automatic right-to-left manga direction and fit-width or fit-page. Bookmarks and progress are keyed by page ID, so they survive reordering and image replacement. At the end of a volume a "You're done · Next volume" card appears; one more page turn opens it. |
| <a href="docs/posters/en/03-library.png"><img src="docs/posters/thumb/en/03-library.webp" alt="Library" width="320"></a> | **Library**<br>Watched folders rescan automatically, and moved or renamed files are recognised by size plus fingerprint. Series are grouped by volume, ratings run 1–5 with filtering and sorting, and every folder shows how many books it holds. |
| <a href="docs/posters/en/04-editor.png"><img src="docs/posters/thumb/en/04-editor.webp" alt="Editing" width="320"></a> | **Editing MCOMIC**<br>Drag to reorder, insert, replace, delete, set the cover, reverse page order — all undoable. Import converts as it goes: CBZ / PDF / image folders become WebP q92, with black-and-white pages keeping whichever of lossless or lossy is smaller. Export to CBZ or an image folder. |
| <a href="docs/posters/en/05-dark.png"><img src="docs/posters/thumb/en/05-dark.webp" alt="Dark mode" width="320"></a> | **Dark mode**<br>Follows the system appearance; the reader and the library switch together. |

| | |
|---|---|
| <a href="docs/posters/en/06-language.png"><img src="docs/posters/thumb/en/06-language.webp" alt="Three languages" width="320"></a> | **Three languages**<br>简体中文 / English / 日本語, following the system language by default. The interface, the macOS menu bar and the help pages all switch together, and the choice is remembered. |
| <a href="docs/posters/en/07-preview.png"><img src="docs/posters/thumb/en/07-preview.webp" alt="System preview" width="320"></a> | **System preview**<br>The cover and first pages live inside the file: a Quick Look thumbnail extension on macOS, Explorer thumbnail, preview pane and property handlers on Windows — recognised without opening the app. |

## Platforms

- **Desktop** (macOS / Windows, Electron): library, reader, MCOMIC editor. Windows adds Explorer thumbnails, a preview pane and a property handler; macOS adds a Quick Look thumbnail extension.
- **Android** (Capacitor): shelf, continue reading, SMB over the local network, pattern lock.
- **iPadOS**: planned, reusing the same web UI.

Format specification: [`temp/comic-format-design.md`](temp/comic-format-design.md). Roadmap: [`docs/PLAN.md`](docs/PLAN.md).

## Design decisions

A few deliberate choices explain why the app is shaped this way:

| Decision | Why |
|---|---|
| Core library in TypeScript, not Rust | One read/write implementation shared by all three targets (Electron / Capacitor / CLI); Rust is reserved for the shell extensions that must be native |
| Files stay in place, index only | Your books should not be "taken over" by an app, and switching apps or machines should need no migration |
| Save appends instead of rewriting | Power-cut safe and nearly instant; the trade-off is a growing file, reclaimed on demand via Compact |
| Replacing an image keeps the page ID | Bookmarks and reading progress are part of the reading experience and should not be lost to one retouched page |
| One shared word list (`@sumi/i18n`) | Desktop, mobile and the main-process menu draw from the same table, so a phrase is never translated two different ways; tests check that all three dictionaries have identical keys and placeholders |
| No auto-update | Auto-update is the only thing that would go online; better to let people download it themselves |

Implementation notes (binary layout, the two-phase fast save, Android SAF random access, shell extension COM
registration) are in "Implementation notes" below.

## Docs site

[reuben-sun.github.io/Sumi-Viewer](https://reuben-sun.github.io/Sumi-Viewer/) (GitHub Pages, built from `website/`):
help and privacy in three languages, plus a [poster page](https://reuben-sun.github.io/Sumi-Viewer/posters/en/).
Settings → About opens the page for the current language in your system browser.

## Implementation notes

| Spec | Implementation |
|---|---|
| Rust `mcomic-core` | TypeScript `@sumi/core`, byte-for-byte to the spec (XXH3 via hash-wasm, zstd decompression via fzstd, compression via Node's built-in zstd) |
| Fast Save §6.3 | Append blocks → fdatasync → write the other header slot → fdatasync; crashes and torn writes fall back to the previous version (tested) |
| Undo last save §6.4 | `Editor.undoLastSave()` re-commits the previous slot's content with a higher seq |
| Compact §4.2 | Temp file → sync → rename; page blocks copied verbatim (never re-encoded), identical content deduplicated |
| Cover §3.7 | The editor generates a ≤512px WebP cover block; black-and-white pages keep whichever is smaller |
| Progress §8.3 | Keyed by `page_id`, so reordering or replacing still points at the same page |
| Three languages | One table in `@sumi/i18n`, shared by desktop, mobile and the main-process menu; missing keys fall back to Chinese, Traditional Chinese falls back to English |
| Theming | Semantic tokens (`tokens.css`) for light / dark / system, with the native title bar and menu bar following |
| Android file access | SAF persistent grants reference the original file; random reads go through a WebView route, `/_sumi/read` (binary, no base64) |
| Android reading | Immersive fullscreen with the screen kept on; volume keys turn pages (only inside the reader, forwarded from `MainActivity.dispatchKeyEvent` to `@sumi/reader`'s `externalNav`); top and bottom bar heights are CSS variables the stage makes room for |
| Jump / bookmarks / auto-repeat | `@sumi/reader`: tap the page number to type a target (`parsePageInput` accepts `12`, `12/300`, full-width digits and decimals, clamped to range); bookmarks keyed by `page_id`; holding the left or right area for 480ms then turns a page every 320ms, stopping on any move or second finger |
| Reading brightness | Android `WindowManager.LayoutParams.screenBrightness` (-1 follows the system, 0.05–1 fixed), restored when leaving the reader |
| Tag write-back | MCOMIC writes `meta.tags` (fast append); CBZ/PDF get a `<name>.sumi.json` next to the file. If the library entry is lost, the sidecar brings the tags back |
| Archive conversion | Dropped `.cbz` / `.zip` files are converted with the current encode settings into `<name>.mcomic`, leaving the archive untouched; several archives each become one book; hold `Shift` to skip conversion |
| macOS thumbnails | Swift `QLThumbnailProvider` plus a Rust static library (reusing the Windows parser through a new C ABI); hand-written Info.plist / entitlements, with `scripts/build-quicklook.mjs` building, signing and registering in one command |

## Roadmap

- iPadOS file plugin and Quick Look extension (reusing this repo's parser)
- Password encryption (AEAD), Trailer (SHA-256), ThumbnailCache block
- Android `DocumentsProvider`
- Optional in-app updates (off by default)

## Posters

Seven 2880×1800 product posters, one set per language, in [`docs/posters/`](docs/posters).

```bash
node scripts/posters/make-demo-books.mjs   # build the demo library from the source illustrations
node scripts/posters/capture-shots.mjs     # capture window shots from the real app, per language
node scripts/posters/render-posters.mjs    # render the posters
```

Copy lives in `scripts/posters/src/strings.js`, layout in `scripts/posters/src/*.html`. The captured screenshots
are intermediates (89 MB) and are gitignored.

---

# Development and builds

Everything below is for people changing this repository. To just use the app, grab an installer from
[Releases](https://github.com/Reuben-Sun/Sumi-Viewer/releases).

## Repository layout

```
packages/core       @sumi/core     MCOMIC v1 read/write in pure TS, shared by all targets: dual header slots, XXH3, Fast Save, Compact, undo, CBZ, natural sort
packages/reader     @sumi/reader   Shared React reader: single / spread / webtoon, RTL, zoom, gestures, prefetch LRU; MCOMIC / PDF (pdf.js) / CBZ sources
packages/i18n       @sumi/i18n     Three-language strings and lookup (desktop, mobile and the main-process menu share one table)
packages/cli        @sumi/cli      mcomic CLI (info / verify / pack / unpack / compact / edit)
packages/shell-ext  Rust COM DLL: Windows thumbnail / preview pane / property handler, plus the C ABI for macOS Quick Look
apps/desktop        Electron desktop app
apps/mobile         Capacitor mobile app (Android; iOS reserved)
website             GitHub Pages: three-language help and privacy pages, poster pages
scripts/posters     Poster capture and render scripts
```

## Working on it

Node 22.12+ (24 recommended).

```bash
npm install
npm test                 # unit tests
npm run typecheck

npm run dev:desktop      # Electron + Vite with hot reload
npm run build:cli && npm run cli -- info some.mcomic

npm run dev:mobile       # mobile UI in a browser (file access falls back to web)
```

End-to-end tests drive the real app (build first):

```bash
npm run e2e              # 16 suites: library, import, tag write-back, ratings, i18n, menus, site, reader edges, theme shots, visual audit
```

## Building the macOS app

```bash
npm run package:mac                  # → apps/desktop/release/SumiViewer-<ver>-mac-<arch>.dmg
npm run package:mac -- --arch arm64 # single architecture
```

The pipeline: build → electron-builder produces the `.app` → build and embed the Quick Look extension (Rust static
library + Swift, universal binary) → re-sign → build the DMG → mount it and verify (architectures, extension,
signature, no Windows DLLs, UTI declarations).

Signing is ad-hoc by default (fine locally, blocked by Gatekeeper when shared). To distribute:

```bash
# 1) Store notarization credentials in the keychain once (app-specific password, not your Apple ID password)
xcrun notarytool store-credentials sumi \
  --apple-id you@example.com --team-id TEAMID --password <app-specific-password>

# 2) Sign the host app and the extension with the same identity
export CSC_NAME="Developer ID Application: Your Name (TEAMID)"

# 3) Build the DMG → submit for notarization → staple the ticket
npm run package:mac -- --identity "$CSC_NAME" --notarize --notary-profile sumi
```

`--notarize` checks the identity first: without a Developer ID certificate it exits immediately instead of building
a package that could never ship.

## Building the Windows app

```bash
npm run dist:win         # → apps/desktop/release/SumiViewer-Setup-<ver>-<arch>.exe
```

The installer registers `.mcomic` (ProgID `MComic.Document`), `.cbz` and `.pdf` file associations plus the shell
integration described below. Configure EV code signing for production (`CSC_LINK` / `CSC_KEY_PASSWORD`).
Building the installer on macOS needs `softwareupdate --install-rosetta` first (makensis is an x86 tool).

### Windows shell integration (thumbnail / preview pane / properties)

`packages/shell-ext` is an in-process COM DLL written in Rust, registering three COM classes:

| Interface | Purpose | Registration |
|---|---|---|
| `IThumbnailProvider` | Cover thumbnails in Explorer's large and extra-large icon views | `ShellEx\{E357FCCD-A995-4576-B01F-234630154E96}` |
| `IPreviewHandler` | Preview pane showing the cover plus the first three pages and the page count | `ShellEx\{8895B1C6-B41F-4C1C-A562-0D564250836F}` |
| `IPropertyStore` | Title / author / tags / page count in Details and search | `ShellEx\{9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3}` |

Implementation notes: supports both `IInitializeWithStream` (cloud placeholder files) and `IInitializeWithFile`;
thumbnails read only the header and the cover block, falling back to page 0 if the cover is broken and returning
`E_FAIL` (Explorer's default icon) if that fails too; encrypted files fall back to the default icon; there is no
mutable global state, so `dllhost.exe` can call it from multiple threads.

```bash
rustup target add x86_64-pc-windows-gnullvm aarch64-pc-windows-gnullvm
node scripts/build-shell-ext.mjs --both   # → apps/desktop/shell-ext/*.dll
cd packages/shell-ext/crate && cargo test  # parser tests against real files written by the TS core
```

After installing, Settings → Windows integration can enable, disable and self-test it; the installer already
registers per user (HKCU, no admin rights).

## Building the Android app

JDK 21 and the Android SDK (platform 37, build-tools).

```bash
npm run build:android    # → apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
cd apps/mobile && npx cap open android   # open in Android Studio
```

`JAVA_HOME` must be JDK 21 (Android Studio's bundled JBR works: `/Applications/Android Studio.app/Contents/jbr/Contents/Home`).

Install on a device:

```bash
ADB=~/Library/Android/sdk/platform-tools/adb
$ADB install -r apps/mobile/android/app/build/outputs/apk/debug/app-debug.apk
```

Vivo / OPPO devices need "Install via USB" enabled in developer options, otherwise you get
`INSTALL_FAILED_ABORTED: User rejected permissions`.

Inspecting the WebView on a device (debug build running):

```bash
node scripts/android-eval.mjs "document.querySelector('.sumi-pageno')?.textContent"
node scripts/android-eval.mjs --json "({w: innerWidth, h: innerHeight})"
```

Release signing (`keystore.properties` and the keystore itself are both gitignored):

```bash
cd apps/mobile/android
keytool -genkeypair -v -keystore sumi-release.jks -alias sumi \
  -keyalg RSA -keysize 2048 -validity 10000
printf 'storeFile=sumi-release.jks\nstorePassword=***\nkeyAlias=sumi\nkeyPassword=***\n' > keystore.properties
./gradlew assembleRelease   # → apps/mobile/android/app/build/outputs/apk/release/app-release.apk
```

Without `keystore.properties` the release task still compiles (unsigned), and `assembleDebug` is unaffected. R8
keeps the Capacitor plugins (annotation-based rules in `proguard-rules.pro`); SAF imports and large-file random
reads have been verified with a release build on a real device.

## Releasing

Pushing a `v*` tag makes GitHub Actions (`.github/workflows/release.yml`) build and publish the release:

```bash
npm run release -- 0.4.1 --push      # bump versions → commit → tag → push
```

- `scripts/release.mjs` bumps every workspace `package.json`, `package-lock.json`, the Rust `Cargo.toml` /
  `Cargo.lock` and Android's `versionName` / `versionCode` (auto-increment). It requires a clean tree, `main`, and
  not being behind the remote. Without `--push` it only commits and tags locally, so you can check first.
- Artifacts: two macOS DMGs (arm64 / x64, with the Quick Look extension), two Windows installers (x64 / arm64,
  with the shell extension), an Android APK when signing is configured, and `SHA256SUMS.txt`. Release notes are
  generated from the commits since the previous tag.
- A version containing `-` (e.g. `0.5.0-beta.1`) is published as a pre-release.
- To verify before a real release: Actions → release → Run workflow, with `publish` set to false.
- The whole run takes about ten minutes; Windows is the slowest.

**Android signing**: CI only produces and publishes a signed APK when the repository has these four secrets
(Settings → Secrets and variables → Actions). Without them it archives a debug build and publishes nothing —
CI's debug signature changes every run, so users could never upgrade over it.

| Secret | Value |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | The keystore, base64 encoded: `base64 -i sumi-release.jks \| pbcopy` |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | Key alias |
| `ANDROID_KEY_PASSWORD` | Key password (omit if it matches the keystore password) |

It must be the same keystore as your local `keystore.properties`, otherwise people who installed a previous version
cannot upgrade.

## License

Released under the [MIT License](LICENSE): use it, modify it, redistribute it, commercially too — keep the
copyright notice and you are done.

Third-party components keep their own licences:

| Component | Role | Licence |
|---|---|---|
| [pdf.js](https://mozilla.github.io/pdf.js/) | PDF rendering | Apache-2.0 |
| [jcifs-ng](https://github.com/AgNO3/jcifs-ng) | SMB on Android | LGPL-2.1 |
| [Electron](https://www.electronjs.org/) / [Capacitor](https://capacitorjs.com/) | Desktop and Android shell | MIT |

The MCOMIC format itself is defined and read/written by Sumi; the spec lives in
[`temp/comic-format-design.md`](temp/comic-format-design.md).

Contact: [2824016820@qq.com](mailto:2824016820@qq.com)

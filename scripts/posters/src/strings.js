// 产品海报的三语文案。每个键在三种语言里都必须存在（scripts/posters/strings.test.ts 会检查）。
// 写法约定：只讲具体做了什么、能省掉什么麻烦，不写比喻和形容词堆叠。
window.POSTER_STRINGS = {
  "zh-Hans": {
    "app.name": "Sumi Viewer",

    "hero.eyebrow": "漫画 · PDF · MCOMIC",
    "hero.title": "整套漫画<br>一个格式装下",
    "hero.lead": "CBZ、PDF、图片文件夹打成 MCOMIC，<br>标签写进文件本身。更小、更快，<br>Mac、平板、手机读同一份。",
    "hero.p1": "MCOMIC", "hero.p2": "标签写回", "hero.p3": "系统预览", "hero.p4": "跨平台", "hero.p5": "免费",
    "hero.note": "390 pt 到 1440 pt，一套代码",

    "read.eyebrow": "阅读",
    "read.title": "翻页、跳页<br>都不闪白",
    "read.f1": "<b>四种布局</b>自动按版式选，也能一键换成单页、双页或条漫。",
    "read.f2": "<b>右 → 左</b>日漫方向自动识别，不用每次手动改设置。",
    "read.f3": "<b>跳页</b>拖进度条直接落到目标页：旧页留着，等新页解码完再换。",
    "read.f4": "<b>书签与进度</b>按页面 ID 记，替换图片、重排页序之后还对得上。",

    "lib.eyebrow": "资料库",
    "lib.title": "几千本也<br>找得到那一本",
    "lib.lead": "标签、系列、评分、文件夹计数，都在同一侧栏里。",
    "lib.f1": "<b>标签写回文件</b>MCOMIC 写进 meta.tags，其他格式写同目录的 .sumi.json，换电脑也在。",
    "lib.f2": "<b>系列聚合</b>按卷号排好，读完一卷直接接下一卷。",
    "lib.f3": "<b>1–5 星</b>可以筛选、排序，也能多选批量打分。",
    "lib.f4": "<b>文件夹计数</b>监视的文件夹自动扫；文件被移动或改名，按指纹认回来。",

    "edit.eyebrow": "编辑 MCOMIC",
    "edit.title": "改一页<br>不用重写整本",
    "edit.f1": "<b>快存</b>只把改动追加到文件尾，写一半断电也能退回上一个完整版本。",
    "edit.f2": "<b>替换不改页面 ID</b>换图之后书签、进度、连读位置照旧有效。",
    "edit.f3": "<b>导入即转码</b>CBZ / PDF / 图片文件夹 → WebP q92，黑白页择优无损。",
    "edit.f4": "<b>整理空间</b>追加的历史攒多了，一键重写瘦身。",

    "dark.eyebrow": "深色模式",
    "dark.title": "跟着系统<br>换深浅",
    "dark.lead": "阅读器、资料库、设置一起换；夜里不用盯白底。",

    "lang.eyebrow": "偏好设置",
    "lang.title": "简体中文 · English<br>日本語",
    "lang.lead": "默认跟随系统语言，也能在设置里指定；界面、菜单、帮助页一起切。",
    "lang.p1": "界面与菜单", "lang.p2": "帮助页", "lang.p3": "记住选择",

    "prev.eyebrow": "系统预览",
    "prev.title": "在 Finder 和资源管理器<br>里就能看到封面",
    "prev.lead": "封面和前几页存在文件里，系统的缩略图扩展直接读，不打开软件也认得出。",
    "prev.f1": "<b>macOS</b>Quick Look 缩略图扩展：Finder 里出封面，空格键预览。",
    "prev.f2": "<b>Windows</b>资源管理器缩略图、预览窗格与属性处理器：右键看到封面、页数、作者。",
    "prev.f3": "<b>Android</b>不用另外装软件，从系统的「打开方式」选 Sumi 就进书架。",
    "prev.caption": "macOS · Finder 画廊视图，缩略图来自 Quick Look 扩展",
    "prev.p1": "Windows 资源管理器", "prev.p2": "Android 打开方式",    "prev.note": "缩略图由系统缓存，换封面后可能要重新生成"
  },

  "en": {
    "app.name": "Sumi Viewer",

    "hero.eyebrow": "Comics · PDF · MCOMIC",
    "hero.title": "Your whole shelf,<br>in one format",
    "hero.lead": "CBZ, PDF and image folders packed into MCOMIC,<br>with the tags written into the file itself.<br>Smaller, faster, and the same file everywhere.",
    "hero.p1": "MCOMIC", "hero.p2": "Tags in file", "hero.p3": "Previews", "hero.p4": "Any platform", "hero.p5": "Free",
    "hero.note": "390 pt to 1440 pt, one codebase",

    "read.eyebrow": "Reading",
    "read.title": "Page turns<br>without the flash",
    "read.f1": "<b>Four layouts</b> Pick one automatically from the layout, or switch to single, spread or webtoon with one click.",
    "read.f2": "<b>Right to left</b> Manga direction is detected, so you never set it per book.",
    "read.f3": "<b>Jumping</b> The bar lands on the target page: the old page stays up until the new one is decoded.",
    "read.f4": "<b>Bookmarks and progress</b> Stored by page ID, so they survive reordering and image replacement.",

    "lib.eyebrow": "Library",
    "lib.title": "Find the one<br>among thousands",
    "lib.lead": "Tags, series, ratings and folder counts all sit in one sidebar.",
    "lib.f1": "<b>Tags written back</b> MCOMIC keeps them in meta.tags, other formats get a .sumi.json next to the file, so they survive a new machine.",
    "lib.f2": "<b>Series grouping</b> Volumes sort by number, and finishing one opens the next.",
    "lib.f3": "<b>1–5 stars</b> Filter, sort, or rate a multi-selection in one go.",
    "lib.f4": "<b>Folder counts</b> Watched folders scan themselves; moved or renamed files are recognised by fingerprint.",

    "edit.eyebrow": "Editing MCOMIC",
    "edit.title": "Change a page<br>without rewriting<br>the book",
    "edit.f1": "<b>Fast save</b> Only the change is appended, so a power cut rolls back to the last complete version.",
    "edit.f2": "<b>Replacing keeps the page ID</b> Bookmarks, progress and reading position all stay valid.",
    "edit.f3": "<b>Transcode on import</b> CBZ / PDF / image folders → WebP q92, black-and-white pages lossless when that wins.",
    "edit.f4": "<b>Compact</b> When appended history piles up, rewrite the file once and slim it down.",

    "dark.eyebrow": "Dark mode",
    "dark.title": "Follows<br>the system",
    "dark.lead": "Reader, library and settings switch together, so nothing stays white at night.",

    "lang.eyebrow": "Preferences",
    "lang.title": "简体中文 · English<br>日本語",
    "lang.lead": "Follows the system language by default, and can be set by hand; the interface, menus and help pages switch together.",
    "lang.p1": "Interface and menus", "lang.p2": "Help pages", "lang.p3": "Choice remembered",

    "prev.eyebrow": "System preview",
    "prev.title": "Finder and Explorer<br>already show the cover",
    "prev.lead": "The cover and first pages live inside the file, so the system's thumbnail extensions read them without the app.",
    "prev.f1": "<b>macOS</b> A Quick Look thumbnail extension: covers in Finder, space bar to preview.",
    "prev.f2": "<b>Windows</b> Explorer thumbnail, preview pane and property handlers: right click for cover, page count and author.",
    "prev.f3": "<b>Android</b> Nothing else to install — pick Sumi from the system's \u201cOpen with\u201d and the book lands on the shelf.",
    "prev.caption": "macOS · Finder gallery view, thumbnails from the Quick Look extension",
    "prev.p1": "Windows Explorer", "prev.p2": "Android Open with",    "prev.note": "Thumbnails are cached by the system; a replaced cover may need regenerating"
  },

  "ja": {
    "app.name": "Sumi Viewer",

    "hero.eyebrow": "マンガ · PDF · MCOMIC",
    "hero.title": "本棚ごと<br>1 つの形式に",
    "hero.lead": "CBZ・PDF・画像フォルダーを MCOMIC に。<br>タグはファイル自体に書き込まれます。<br>Mac・タブレット・スマホで同じファイル。",
    "hero.p1": "MCOMIC", "hero.p2": "タグ書き戻し", "hero.p3": "プレビュー", "hero.p4": "マルチ OS", "hero.p5": "無料",
    "hero.note": "390 pt から 1440 pt、コードは 1 つ",

    "read.eyebrow": "読書",
    "read.title": "ページ送りも<br>ジャンプも白飛びしない",
    "read.f1": "<b>4 つのレイアウト</b>見開きから自動で選び、単ページ・見開き・縦スクロールへ 1 クリックで切替。",
    "read.f2": "<b>右 → 左</b>マンガの方向を自動判定。本ごとに設定し直す必要はありません。",
    "read.f3": "<b>ジャンプ</b>バーを動かすと目的のページへ。新しいページのデコードが終わるまで前のページを出したままにします。",
    "read.f4": "<b>しおりと進捗</b>ページ ID で記録するので、画像の差し替えやページ順の変更後も有効です。",

    "lib.eyebrow": "ライブラリ",
    "lib.title": "数千冊から<br>1 冊を探す",
    "lib.lead": "タグ、シリーズ、評価、フォルダーの冊数がひとつのサイドバーに。",
    "lib.f1": "<b>タグをファイルへ</b>MCOMIC は meta.tags に、その他の形式は同じフォルダーの .sumi.json に。別の端末でも残ります。",
    "lib.f2": "<b>シリーズでまとめる</b>巻号順に並び、1 巻を読み終えると次へ進めます。",
    "lib.f3": "<b>1〜5 の星</b>絞り込み、並べ替え、複数選択での一括評価ができます。",
    "lib.f4": "<b>フォルダーの冊数</b>監視フォルダーは自動で走査。移動や名前の変更は指紋で見つけ直します。",

    "edit.eyebrow": "MCOMIC を編集",
    "edit.title": "1 ページの変更で<br>本全体を<br>書き直さない",
    "edit.f1": "<b>高速保存</b>変更分だけを末尾に追記。書き込み中に電源が落ちても直前の完全な版に戻せます。",
    "edit.f2": "<b>差し替えてもページ ID は同じ</b>しおりも進捗も読んでいた位置もそのまま有効です。",
    "edit.f3": "<b>取り込み時に変換</b>CBZ / PDF / 画像フォルダー → WebP q92。白黒ページは可逆が有利ならそちらで。",
    "edit.f4": "<b>整理</b>追記が溜まったら、一度だけ書き直して軽くします。",

    "dark.eyebrow": "ダークモード",
    "dark.title": "OS の設定に<br>そのまま従う",
    "dark.lead": "リーダーもライブラリも設定も一緒に切り替わるので、夜に白い画面を見ずに済みます。",

    "lang.eyebrow": "設定",
    "lang.title": "简体中文 · English<br>日本語",
    "lang.lead": "既定では OS の言語に従い、手動でも指定できます。画面・メニュー・ヘルプが一緒に切り替わります。",
    "lang.p1": "画面とメニュー", "lang.p2": "ヘルプ", "lang.p3": "選択を記憶",

    "prev.eyebrow": "OS のプレビュー",
    "prev.title": "Finder とエクスプローラーで<br>そのまま表紙が見える",
    "prev.lead": "表紙と最初の数ページはファイルの中にあり、OS のサムネイル拡張が直接読みます。アプリを開かなくても分かります。",
    "prev.f1": "<b>macOS</b> Quick Look のサムネイル拡張。Finder に表紙が出て、スペースキーでプレビューできます。",
    "prev.f2": "<b>Windows</b> エクスプローラーのサムネイル・プレビューウィンドウ・プロパティハンドラー。右クリックで表紙・ページ数・作者。",
    "prev.f3": "<b>Android</b> 別のアプリは不要。OS の「アプリで開く」から Sumi を選べば本棚に入ります。",
    "prev.caption": "macOS · Finder のギャラリー表示。サムネイルは Quick Look 拡張から",
    "prev.p1": "Windows エクスプローラー", "prev.p2": "Android の「アプリで開く」",    "prev.note": "サムネイルは OS がキャッシュします。表紙を差し替えたら再生成が必要な場合があります"
  }
};

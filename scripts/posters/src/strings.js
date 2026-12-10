// Poster copy in every language. Each poster's HTML marks its text with data-i18n="key"; i18n.js
// fills it in for the language named in the page's ?lang= (Simplified Chinese when there is none).
// Values may hold <br> and <b>. Keep the three languages' keys in step.
window.POSTER_STRINGS = {
  "zh-Hans": {
    "app.name": "Sumi Viewer",

    "hero.eyebrow": "漫画 · PDF · MCOMIC",
    "hero.title": "整套漫画<br>一个格式装下",
    "hero.lead": "CBZ、PDF、图片文件夹打成 MCOMIC，<br>标签写进文件本身。更小、更快，<br>Mac、平板、手机读同一份。",
    "hero.p1": "MCOMIC", "hero.p2": "标签写回", "hero.p3": "系统预览", "hero.p4": "跨平台", "hero.p5": "免费",
    "hero.note": "390 pt 到 1440 pt，一套代码",

    "read.eyebrow": "阅读",
    "read.title": "双页对开<br>没有一丝缝隙",
    "read.f1": "<b>四种模式</b>自动、单页、双页、条漫，按书的版式一键切换。",
    "read.f2": "<b>预解码双缓冲</b>翻页不闪白，跳页也直接落到目标页。",
    "read.f3": "<b>方向与适配</b>右→左日漫、适配宽度或整页，滚轮与手势都能用。",
    "read.f4": "<b>书签与进度</b>按页面 ID 记录，重排、替换图片后依然对得上。",

    "lib.eyebrow": "资料库",
    "lib.title": "书架会自己<br>整理好",
    "lib.lead": "监视文件夹自动扫描，移动或改名也能按指纹认回来。",
    "lib.f1": "<b>系列聚合</b>同系列按卷号排序，读完一卷直接接下一卷。",
    "lib.f2": "<b>1–5 星评分</b>详情栏点星、多选批量打分，可按星级筛选与排序。",
    "lib.f3": "<b>标签与备注</b>写回文件的 meta.tags，换机器、丢索引都不怕。",
    "lib.f4": "<b>文件夹计数</b>侧栏直接看到每个文件夹里有多少本。",

    "edit.eyebrow": "编辑 MCOMIC",
    "edit.title": "拖一下就重排<br>保存是瞬时的",
    "edit.f1": "<b>快存</b>只追加改动并轮换头部，断电也能回到上一版本。",
    "edit.f2": "<b>替换不改 ID</b>换图后书签与进度照旧有效。",
    "edit.f3": "<b>整理空间</b>历史数据攒多了，一键重写瘦身。",
    "edit.f4": "<b>导入即转码</b>CBZ / PDF / 图片文件夹，默认 WebP q92，黑白页择优无损。",

    "dark.eyebrow": "深色模式",
    "dark.title": "夜里读到很晚<br>也不刺眼",
    "dark.lead": "跟随系统外观自动切换，阅读器与资料库一起换。",

    "lang.eyebrow": "偏好设置",
    "lang.title": "简体中文 · English<br>日本語",
    "lang.lead": "跟随系统语言，也可以手动指定。界面、菜单、帮助页面一起切。",
    "lang.p1": "三语界面", "lang.p2": "帮助与隐私页", "lang.p3": "记忆选择",

    "privacy.eyebrow": "隐私",
    "privacy.title": "没有服务器<br>也没有账号",
    "privacy.lead": "不收集、不上传、不统计。你的书只在你自己的磁盘上。",
    "privacy.f1": "<b>不联网</b>没有自动更新、远程配置与推送服务。",
    "privacy.f2": "<b>数据本机</b>索引与缩略图都在应用数据目录，卸载即清除。",
    "privacy.f3": "<b>可审计</b>隐私说明逐条列出数据位置与每条权限的用途。",
    "privacy.tag": "设置 → 关于：帮助 · 隐私说明 · 联系我们"
  },

  "en": {
    "app.name": "Sumi Viewer",

    "hero.eyebrow": "Comics · PDF · MCOMIC",
    "hero.title": "Your whole shelf,<br>in one format",
    "hero.lead": "CBZ, PDF and image folders packed into MCOMIC,<br>with the tags written into the file itself.<br>Smaller, faster, and the same file everywhere.",
    "hero.p1": "MCOMIC", "hero.p2": "Tags in file", "hero.p3": "Previews", "hero.p4": "Any platform", "hero.p5": "Free",
    "hero.note": "390 pt to 1440 pt, one codebase",

    "read.eyebrow": "Reading",
    "read.title": "Facing pages<br>with no gap at all",
    "read.f1": "<b>Four modes</b>Auto, single, spread and webtoon, one click apart.",
    "read.f2": "<b>Predecoded double buffer</b>No white flash between pages; jumps land straight on the target.",
    "read.f3": "<b>Direction and fit</b>Right-to-left manga, fit width or whole page, wheel and gestures.",
    "read.f4": "<b>Bookmarks and progress</b>Keyed by page ID, so they survive reordering and image replacement.",

    "lib.eyebrow": "Library",
    "lib.title": "A shelf that<br>sorts itself",
    "lib.lead": "Watched folders rescan automatically, and moved or renamed files are recognised by fingerprint.",
    "lib.f1": "<b>Series grouping</b>Volumes in order, and the end of a volume offers the next one.",
    "lib.f2": "<b>1–5 star ratings</b>Click in the details panel, rate in bulk, filter and sort by stars.",
    "lib.f3": "<b>Tags and notes</b>Written back into meta.tags, so they survive a new machine or a lost index.",
    "lib.f4": "<b>Folder counts</b>See how many books each folder holds, right in the sidebar.",

    "edit.eyebrow": "Editing MCOMIC",
    "edit.title": "Drag to reorder,<br>save in an instant",
    "edit.f1": "<b>Fast save</b>Appends changes and rotates the header; even a power cut falls back safely.",
    "edit.f2": "<b>Replace keeps IDs</b>Bookmarks and reading progress still apply after swapping an image.",
    "edit.f3": "<b>Compact</b>When history piles up, rewrite the file in one click.",
    "edit.f4": "<b>Convert on import</b>CBZ / PDF / image folders become WebP q92, with lossless for line art.",

    "dark.eyebrow": "Dark mode",
    "dark.title": "Reading late<br>should not glare",
    "dark.lead": "Follows the system appearance; the reader and the library switch together.",

    "lang.eyebrow": "Preferences",
    "lang.title": "简体中文 · English<br>日本語",
    "lang.lead": "Follow the system language, or pick one. The interface, menus and help pages all switch.",
    "lang.p1": "Three languages", "lang.p2": "Help and privacy", "lang.p3": "Choice remembered",

    "privacy.eyebrow": "Privacy",
    "privacy.title": "No server,<br>no account",
    "privacy.lead": "Nothing collected, nothing uploaded, nothing measured. Your books stay on your own disk.",
    "privacy.f1": "<b>Never online</b>No auto-update, no remote config, no push service.",
    "privacy.f2": "<b>Local data</b>The index and thumbnails live in the app data folder; uninstalling clears them.",
    "privacy.f3": "<b>Auditable</b>The privacy notice lists every data location and the purpose of each permission.",
    "privacy.tag": "Settings → About: Help · Privacy · Contact"
  },

  "ja": {
    "app.name": "Sumi Viewer",

    "hero.eyebrow": "コミック · PDF · MCOMIC",
    "hero.title": "本棚ごと<br>1 つの形式に",
    "hero.lead": "CBZ・PDF・画像フォルダーを MCOMIC に。<br>タグはファイル自体に書き込まれます。<br>Mac・タブレット・スマホで同じファイル。",
    "hero.p1": "MCOMIC", "hero.p2": "タグ書き戻し", "hero.p3": "プレビュー", "hero.p4": "マルチ OS", "hero.p5": "無料",
    "hero.note": "390 pt から 1440 pt、コードは 1 つ",

    "read.eyebrow": "読書",
    "read.title": "見開きでも<br>隙間はありません",
    "read.f1": "<b>4 つのモード</b>自動・単ページ・見開き・縦スクロールをワンクリックで。",
    "read.f2": "<b>先読みのダブルバッファ</b>ページ送りで白く光らず、ジャンプも目的のページへ直行。",
    "read.f3": "<b>方向と合わせ方</b>右→左の漫画、幅合わせ・ページ全体、ホイールとジェスチャー。",
    "read.f4": "<b>しおりと進捗</b>ページ ID で記録するので、並べ替えや画像の差し替え後も有効です。",

    "lib.eyebrow": "ライブラリ",
    "lib.title": "本棚は<br>ひとりでに整う",
    "lib.lead": "監視フォルダーは自動で再スキャン。移動や名前の変更も指紋で見つけ直します。",
    "lib.f1": "<b>シリーズの集約</b>巻号順に並び、読み終えると次の巻を提案します。",
    "lib.f2": "<b>星 1〜5 の評価</b>詳細で星を押す、まとめて評価、星での絞り込みと並べ替え。",
    "lib.f3": "<b>タグとメモ</b>meta.tags に書き戻すので、別の端末や索引の消失にも耐えます。",
    "lib.f4": "<b>フォルダーの冊数</b>サイドバーで各フォルダーの冊数がすぐ分かります。",

    "edit.eyebrow": "MCOMIC の編集",
    "edit.title": "ドラッグで並べ替え<br>保存は一瞬",
    "edit.f1": "<b>高速保存</b>変更を追記してヘッダーを切り替えるだけ。電源が落ちても戻せます。",
    "edit.f2": "<b>差し替えても ID は同じ</b>しおりと進捗はそのまま有効です。",
    "edit.f3": "<b>整理</b>履歴が溜まったらワンクリックで書き直して軽くします。",
    "edit.f4": "<b>読み込み時に変換</b>CBZ / PDF / 画像フォルダーを WebP q92 に。白黒は可逆も選べます。",

    "dark.eyebrow": "ダークモード",
    "dark.title": "夜更かしの読書も<br>目に優しく",
    "dark.lead": "システムの外観に合わせて、リーダーもライブラリも一緒に切り替わります。",

    "lang.eyebrow": "設定",
    "lang.title": "简体中文 · English<br>日本語",
    "lang.lead": "システムの言語に合わせるか、手動で選べます。画面・メニュー・ヘルプも一緒に切り替わります。",
    "lang.p1": "3 言語の画面", "lang.p2": "ヘルプとプライバシー", "lang.p3": "選択を記憶",

    "privacy.eyebrow": "プライバシー",
    "privacy.title": "サーバーも<br>アカウントもありません",
    "privacy.lead": "収集も送信も計測もしません。本はあなたのディスクの中だけにあります。",
    "privacy.f1": "<b>外部に接続しない</b>自動更新・リモート設定・プッシュ通知はありません。",
    "privacy.f2": "<b>データは端末内</b>索引とサムネイルはアプリのデータフォルダー。削除すれば消えます。",
    "privacy.f3": "<b>検証できる</b>プライバシー説明に保存場所と各権限の用途を明記しています。",
    "privacy.tag": "設定 → このアプリについて：ヘルプ · プライバシー · お問い合わせ"
  }
};

/**
 * 阅读器的界面语言。
 *
 * 这个包同时被桌面端（Electron）和安卓端（Capacitor）引用，不能直接 import 宿主的 i18n，
 * 所以自己存一份 `Lang`；宿主在启动时调用 `setReaderLang()` 对齐。
 * 文案键与宿主一致（`reader.*`），桌面端把同一份字典传给这里，避免两套词表。
 */
export type ReaderLang = 'zh-Hans' | 'en' | 'ja';

type Table = Record<string, string>;

const ZH: Table = {
  'reader.auto': '自动',
  'reader.single': '单页',
  'reader.double': '双页',
  'reader.scroll': '条漫',
  'reader.noPages': '这本书没有页面',
  'reader.back': '返回 (Esc)',
  'reader.switchMode': '切换模式',
  'reader.rtlJune': '右→左（日漫）',
  'reader.ltr': '左→右',
  'reader.rtl': '右→左',
  'reader.fitWidth': '适配宽度',
  'reader.fitPage': '适配页面',
  'reader.bookmarked': '当前页已加书签',
  'reader.bookmark': '书签',
  'reader.fullscreen': '全屏 (F)',
  'reader.lastPage': '已经是最后一页',
  'reader.firstPage': '已经是第一页',
  'reader.nextVolume': '下一卷',
  'reader.finished': '读完了 · 下一卷',
  'reader.continueReading': '继续阅读',
  'reader.jumpToPage': '跳转到页',
  'reader.pageInputHint': '点击输入页码跳转',
  'reader.bookmarks': '书签',
  'reader.removeBookmark': '取消当前页书签',
  'reader.addBookmark': '收藏当前页（第 {n} 页）',
  'reader.noBookmarks': '还没有书签',
  'reader.goneFromFile': '该页已不在文件中',
  'reader.jumpToN': '跳到第 {n} 页',
  'reader.invalid': '已失效',
  'reader.pageN': '第 {n} 页',
  'reader.deleteBookmark': '删除书签',
  'reader.brokenPage': '第 {n} 页已损坏或无法解码',
  'reader.close': '关闭 (Esc)',
};

const EN: Table = {
  'reader.auto': 'Auto',
  'reader.single': 'Single',
  'reader.double': 'Spread',
  'reader.scroll': 'Webtoon',
  'reader.noPages': 'This book has no pages',
  'reader.back': 'Back (Esc)',
  'reader.switchMode': 'Switch mode',
  'reader.rtlJune': 'Right→left (manga)',
  'reader.ltr': 'Left→right',
  'reader.rtl': 'Right→left',
  'reader.fitWidth': 'Fit width',
  'reader.fitPage': 'Fit page',
  'reader.bookmarked': 'This page is bookmarked',
  'reader.bookmark': 'Bookmark',
  'reader.fullscreen': 'Fullscreen (F)',
  'reader.lastPage': 'This is the last page',
  'reader.firstPage': 'This is the first page',
  'reader.nextVolume': 'Next volume',
  'reader.finished': "You're done · Next volume",
  'reader.continueReading': 'Continue reading',
  'reader.jumpToPage': 'Jump to page',
  'reader.pageInputHint': 'Type a page number to jump',
  'reader.bookmarks': 'Bookmarks',
  'reader.removeBookmark': 'Remove bookmark on this page',
  'reader.addBookmark': 'Bookmark this page (page {n})',
  'reader.noBookmarks': 'No bookmarks yet',
  'reader.goneFromFile': 'This page is no longer in the file',
  'reader.jumpToN': 'Go to page {n}',
  'reader.invalid': 'Gone',
  'reader.pageN': 'Page {n}',
  'reader.deleteBookmark': 'Delete bookmark',
  'reader.brokenPage': 'Page {n} is broken or cannot be decoded',
  'reader.close': 'Close (Esc)',
};

const JA: Table = {
  'reader.auto': '自動',
  'reader.single': '単ページ',
  'reader.double': '見開き',
  'reader.scroll': '縦スクロール',
  'reader.noPages': 'この本にはページがありません',
  'reader.back': '戻る (Esc)',
  'reader.switchMode': '表示モードを切り替え',
  'reader.rtlJune': '右→左（漫画）',
  'reader.ltr': '左→右',
  'reader.rtl': '右→左',
  'reader.fitWidth': '幅に合わせる',
  'reader.fitPage': 'ページに合わせる',
  'reader.bookmarked': 'このページはしおり済み',
  'reader.bookmark': 'しおり',
  'reader.fullscreen': '全画面 (F)',
  'reader.lastPage': '最後のページです',
  'reader.firstPage': '最初のページです',
  'reader.nextVolume': '次の巻',
  'reader.finished': '読了 · 次の巻',
  'reader.continueReading': '続きを読む',
  'reader.jumpToPage': 'ページへ移動',
  'reader.pageInputHint': 'ページ番号を入力して移動',
  'reader.bookmarks': 'しおり',
  'reader.removeBookmark': 'このページのしおりを外す',
  'reader.addBookmark': 'このページにしおりを挿む（{n} ページ）',
  'reader.noBookmarks': 'しおりはまだありません',
  'reader.goneFromFile': 'このページはファイル内に存在しません',
  'reader.jumpToN': '{n} ページへ移動',
  'reader.invalid': '無効',
  'reader.pageN': '{n} ページ',
  'reader.deleteBookmark': 'しおりを削除',
  'reader.brokenPage': '{n} ページ目が壊れているか、読み込めません',
  'reader.close': '閉じる (Esc)',
};

const TABLES: Record<ReaderLang, Table> = { 'zh-Hans': ZH, en: EN, ja: JA };

let lang: ReaderLang = 'zh-Hans';

export function setReaderLang(next: ReaderLang) {
  lang = next;
}

export function getReaderLang(): ReaderLang {
  return lang;
}

/** 查词：当前语言 → 中文 → 键名；`{name}` 占位替换 */
export function t(key: string, params?: Record<string, string | number>): string {
  const text = TABLES[lang]?.[key] ?? ZH[key] ?? key;
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
}

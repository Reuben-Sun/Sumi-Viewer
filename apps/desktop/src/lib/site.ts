/**
 * 帮助与隐私页面的地址。
 *
 * 页面托管在 GitHub Pages（`website/` 目录），三种语言各自一页；具体打开哪一页跟随
 * 当前界面语言，用户不用自己挑。地址集中在这里，改域名只改一处。
 */
import type { Lang } from './i18n';

export const SITE_BASE = 'https://reuben-sun.github.io/Sumi-Viewer';

export const HELP_EMAIL = '2824016820@qq.com';
export const REPO_URL = 'https://github.com/Reuben-Sun/Sumi-Viewer';

export function helpUrl(lang: Lang): string {
  return `${SITE_BASE}/${lang}/help.html`;
}

export function privacyUrl(lang: Lang): string {
  return `${SITE_BASE}/${lang}/privacy.html`;
}

export const issuesUrl = `${REPO_URL}/issues`;
export const mailtoUrl = `mailto:${HELP_EMAIL}`;

/**
 * 帮助与隐私页面的地址（GitHub Pages）。跟随界面语言，用户不用自己挑。
 */
import type { Lang } from './i18n';

export const SITE_BASE = 'https://reuben-sun.github.io/Sumi-Viewer';
export const HELP_EMAIL = '2824016820@qq.com';
export const REPO_URL = 'https://github.com/Reuben-Sun/Sumi-Viewer';
export const helpUrl = (lang: Lang) => `${SITE_BASE}/${lang}/help.html`;
export const privacyUrl = (lang: Lang) => `${SITE_BASE}/${lang}/privacy.html`;
export const mailtoUrl = `mailto:${HELP_EMAIL}`;

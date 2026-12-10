/**
 * 文档站（GitHub Pages）与联系方式。桌面菜单、桌面设置、移动端设置共用，改地址只改这里。
 */
import type { Lang } from './core';

export const SITE_BASE = 'https://reuben-sun.github.io/Sumi-Viewer';
export const HELP_EMAIL = '2824016820@qq.com';
export const REPO_URL = 'https://github.com/Reuben-Sun/Sumi-Viewer';
export const ISSUES_URL = `${REPO_URL}/issues`;
export const MAILTO_URL = `mailto:${HELP_EMAIL}`;

export const helpUrl = (lang: Lang) => `${SITE_BASE}/${lang}/help.html`;
export const privacyUrl = (lang: Lang) => `${SITE_BASE}/${lang}/privacy.html`;

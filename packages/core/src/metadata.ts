export type ReadingDirection = 'ltr' | 'rtl' | 'ttb';

export interface Metadata {
  schema: number;
  title: string;
  titleSort?: string;
  author: string[];
  series?: string;
  volume?: number | null;
  chapter?: string;
  language?: string;
  tags: string[];
  description?: string;
  creator?: string;
  createdAt?: string;
  modifiedAt?: string;
  readingDirection: ReadingDirection;
  pageCount: number;
  custom: Record<string, unknown>;
  /** 未知字段原样保留 */
  [k: string]: unknown;
}

export const CREATOR = 'sumi-viewer/0.1 (mcomic-ts)';

export function defaultMetadata(partial: Partial<Metadata> = {}): Metadata {
  const now = new Date().toISOString();
  return {
    schema: 1,
    title: '',
    author: [],
    tags: [],
    description: '',
    creator: CREATOR,
    createdAt: now,
    modifiedAt: now,
    readingDirection: 'ltr',
    pageCount: 0,
    custom: {},
    ...partial,
  };
}

export function parseMetadata(raw: Uint8Array): Metadata {
  let text = new TextDecoder('utf-8').decode(raw);
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const obj = JSON.parse(text) as Partial<Metadata>;
  const m = defaultMetadata({ createdAt: undefined, modifiedAt: undefined, creator: undefined });
  const out = { ...m, ...obj } as Metadata;
  if (!Array.isArray(out.author)) out.author = out.author ? [String(out.author)] : [];
  if (!Array.isArray(out.tags)) out.tags = [];
  if (out.readingDirection !== 'rtl' && out.readingDirection !== 'ttb') out.readingDirection = 'ltr';
  if (!out.custom || typeof out.custom !== 'object') out.custom = {};
  return out;
}

export function serializeMetadata(m: Metadata): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(m));
}

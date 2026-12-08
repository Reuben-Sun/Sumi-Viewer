import { Editor } from '@sumi/core';
import type { LibraryItem } from './library';
import { normalizeTags, parseSidecar, serializeSidecar, sidecarPath } from './sidecar';
import { ipcFS, sumi } from './sumi';

export interface WriteBackResult {
  /** 写进 MCOMIC 元数据块的本数 */
  mcomic: number;
  /** 写了随行 .sumi.json 的本数 */
  sidecar: number;
  /** 文件里已经是这些标签 / 正在编辑器里编辑，未动 */
  unchanged: number;
  errors: string[];
}

const same = (a: string[], b: string[]) =>
  a.length === b.length && a.every((t) => b.some((x) => x.toLowerCase() === t.toLowerCase()));

/** 资料库标签与文件里的标签不一致 → 有内容可写回（与 writeBackTags 的判定一致） */
export function needsWriteBack(it: Pick<LibraryItem, 'tags' | 'fileTags' | 'missing'>): boolean {
  if (it.missing) return false;
  return !same(normalizeTags(it.tags), it.fileTags);
}

/**
 * 把资料库里的标签落到文件上：MCOMIC 写 meta.tags（快存，追加而非重写整个文件），
 * 其它格式写同目录的 `<文件>.sumi.json`，不碰原文件。
 *
 * `liveEditor` 是当前编辑器里打开的文件：它保存时本来就会写 meta，跳过以免互相覆盖。
 */
export async function writeBackTags(items: LibraryItem[], liveEditorPath?: string): Promise<WriteBackResult> {
  const r: WriteBackResult = { mcomic: 0, sidecar: 0, unchanged: 0, errors: [] };
  for (const it of items) {
    const tags = normalizeTags(it.tags);
    try {
      if (it.path === liveEditorPath) {
        r.unchanged++;
        continue;
      }
      if (it.kind === 'mcomic') {
        if (same(tags, it.fileTags)) {
          r.unchanged++;
          continue;
        }
        const ed = await Editor.open(ipcFS, it.path);
        try {
          ed.setMeta({ tags });
          await ed.saveFast({ force: true });
        } finally {
          await ed.close();
        }
        r.mcomic++;
      } else {
        await sumi.fs.writeFile(sidecarPath(it.path), serializeSidecar(tags));
        r.sidecar++;
      }
    } catch (e) {
      r.errors.push(`${it.title}：${(e as Error).message ?? String(e)}`);
    }
  }
  return r;
}

/** 读非 MCOMIC 书的随行标签（库索引丢失后用它把标签找回来） */
export async function readSidecarTags(bookPath: string): Promise<string[] | null> {
  const p = sidecarPath(bookPath);
  try {
    if (!(await sumi.fs.exists(p))) return null;
    return parseSidecar(new TextDecoder().decode(await sumi.fs.readFile(p)))?.tags ?? null;
  } catch {
    return null;
  }
}

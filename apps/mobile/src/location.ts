/**
 * 这本书的文件到底在哪：应用私有目录、手机上的某个文件夹、还是网络（SMB）。
 *
 * 安卓上有三种引用形态（见 platform.ts 的 BookRef）：
 *   file:///data/user/0/com.sumi.viewer/files/books/x.mcomic   SMB 导入时拷贝进私有目录
 *   content://com.android.externalstorage.documents/…         系统选择器选中的文件/文件夹（只记引用）
 *   smb://host/share/path                                     直接读网络位置
 * 这三种在书架上看起来一模一样，用户看不出删掉原文件会不会把书弄丢，所以要把位置讲清楚。
 */

export type PlaceKind = 'app' | 'device' | 'network' | 'other';

export interface Place {
  kind: PlaceKind;
  /** 一句话说明，如「应用内部」「手机存储/Download/SumiBooks」 */
  label: string;
  /** 目录部分；根目录或拿不到时为空串 */
  dir: string;
  /** 文件名 */
  name: string;
  /** 补充说明：给用户看的后果提示 */
  hint: string;
}

const EXT_AUTH = 'com.android.externalstorage.documents';
const DL_AUTH = 'com.android.providers.downloads.documents';

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** 去掉查询串与结尾斜杠，便于展示与比较 */
function trim(u: string): string {
  return u.split('#')[0].split('?')[0].replace(/\/+$/, '');
}

/** content:// 里的 document id（externalstorage 用的 `primary:Download/x` 这种） */
function documentId(uri: string): string {
  const at = uri.indexOf('/document/');
  if (at < 0) return '';
  return decode(uri.slice(at + '/document/'.length));
}

/** `primary:Download/SumiBooks/a.mcomic` → `内部存储/Download/SumiBooks/a.mcomic` */
function volumePath(docId: string): string {
  const m = /^([^:]+):(.*)$/.exec(docId);
  if (!m) return docId;
  const [, volume, rest] = m;
  const root = volume === 'primary' ? '内部存储' : volume === 'home' ? '文档' : `存储卡 ${volume}`;
  return rest ? `${root}/${rest}` : root;
}

const parentOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '');

export function placeOf(ref: { uri: string; name: string }): Place {
  const uri = trim(ref.uri);
  const name = ref.name || (uri.includes('/') ? decode(uri.slice(uri.lastIndexOf('/') + 1)) : uri);

  if (uri.startsWith('smb://')) {
    const rest = decode(uri.slice('smb://'.length));
    const [host, ...parts] = rest.split('/');
    return {
      kind: 'network',
      label: `网络位置 SMB · ${host}`,
      dir: parts.slice(0, -1).join('/'),
      name: parts[parts.length - 1] || name,
      hint: '每次打开都从网络读取；断网或 NAS 关机时打不开',
    };
  }

  if (uri.startsWith('file://')) {
    const path = decode(uri.slice('file://'.length));
    const inApp = path.includes('/files/books/');
    if (inApp) {
      const file = path.slice(path.indexOf('/files/books/') + '/files/books/'.length);
      return {
        kind: 'app',
        label: '应用内部存储',
        dir: 'files/books',
        name: file,
        hint: '已拷贝进 App；删除手机上的原文件不影响阅读',
      };
    }
    const inside = /\/data\/user\/\d+\/[^/]+\/(.+)$/.exec(path);
    return {
      kind: 'app',
      label: '应用内部存储',
      dir: inside ? parentOf(inside[1]) : parentOf(path).replace(/^.*\/data\//, 'data/'),
      name: path.slice(path.lastIndexOf('/') + 1),
      hint: 'App 私有目录；卸载应用会一起删除',
    };
  }

  if (uri.startsWith('content://')) {
    const auth = uri.slice('content://'.length).split('/')[0];
    const doc = documentId(uri);
    if (auth === EXT_AUTH || doc) {
      const full = volumePath(doc);
      const shown = full || name;
      return {
        kind: 'device',
        label: '手机存储',
        dir: parentOf(shown),
        name: shown.slice(shown.lastIndexOf('/') + 1) || name,
        hint: '只记录了位置，没有拷贝；原文件被移动或删除后这里就打不开了',
      };
    }
    if (auth === DL_AUTH) {
      return {
        kind: 'device',
        label: '下载',
        dir: '下载',
        name,
        hint: '只记录了位置，没有拷贝；原文件被移动或删除后这里就打不开了',
      };
    }
    return {
      kind: 'other',
      label: `其他应用提供 · ${auth}`,
      dir: '',
      name,
      hint: '文件由其他应用提供；那个应用删掉文件后就打不开了',
    };
  }

  return { kind: 'other', label: '未知位置', dir: '', name, hint: '无法判断文件位置' };
}

/** 分享/导出时用的 MIME：让接收方能挑对打开方式 */
export function mimeOf(name: string): string {
  const ext = name.toLowerCase().slice(name.lastIndexOf('.') + 1);
  switch (ext) {
    case 'mcomic':
      return 'application/x-mcomic';
    case 'pdf':
      return 'application/pdf';
    case 'cbz':
    case 'zip':
      return 'application/vnd.comicbook+zip';
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    case 'avif':
      return 'image/avif';
    default:
      return 'application/octet-stream';
  }
}

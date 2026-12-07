/**
 * 统一把 catch 到的异常变成一句可读的话。
 * pdf.js、Capacitor 插件、Java 侧都可能抛非 Error 对象（只有 name/message），
 * 直接 String(e) 会得到 [object Object]，用户看不懂。
 */
export function errText(e: unknown): string {
  if (e == null) return '未知错误';
  if (typeof e === 'string') return e.trim() || '未知错误';
  if (typeof e === 'number' || typeof e === 'boolean') return String(e);
  if (typeof e === 'object') {
    const o = e as { message?: unknown; name?: unknown };
    if (typeof o.message === 'string' && o.message.trim()) return o.message;
    if (typeof o.name === 'string' && o.name.trim()) return o.name;
    return '未知错误';
  }
  return String(e);
}

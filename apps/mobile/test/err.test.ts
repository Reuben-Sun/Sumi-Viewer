import { describe, expect, it } from 'vitest';
import { errText } from '../src/err';

describe('errText：把各种异常变成可读中文', () => {
  it('Error 用 message', () => {
    expect(errText(new Error('文件已损坏'))).toBe('文件已损坏');
  });

  it('带 message 的对象（pdf.js 的 PDFException 等）', () => {
    expect(errText({ name: 'InvalidPDFException', message: 'Invalid PDF structure' })).toBe('Invalid PDF structure');
  });

  it('只有 name 的对象', () => {
    expect(errText({ name: 'UnknownErrorException' })).toBe('UnknownErrorException');
  });

  it('字符串原样返回', () => {
    expect(errText('没有访问权限')).toBe('没有访问权限');
  });

  it('空 message 回落到 name / 兜底文案', () => {
    expect(errText({ name: 'EIO', message: '' })).toBe('EIO');
    expect(errText({ code: 42 })).toBe('未知错误');
    expect(errText(null)).toBe('未知错误');
    expect(errText(undefined)).toBe('未知错误');
  });

  it('数字与布尔也能读', () => {
    expect(errText(500)).toBe('500');
    expect(errText(false)).toBe('false');
  });

  it('不返回 [object Object]', () => {
    for (const e of [{}, { a: 1 }, new Error('x'), { message: {} }]) expect(errText(e)).not.toContain('[object');
  });
});

import { chromium } from 'playwright-core';
import { readdirSync } from 'node:fs';
const CHROME='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SRC='/Users/reubensun/code/Sumi-Viewer/scripts/posters/src';
const posters=readdirSync(SRC).filter(f=>/^\d\d-.+\.html$/.test(f)).sort();
const b=await chromium.launch({executablePath:CHROME});
const p=await b.newPage({viewport:{width:1440,height:900}});
for (const f of posters) {
  for (const l of ['zh-Hans','en','ja']) {
    await p.goto(`file://${SRC}/${f}?lang=${l}`);
    await p.waitForTimeout(250);
    const r=await p.evaluate(()=>{
      const out={};
      for (const sel of ['.copy','.copy .features','.copy .pills','.footnote','.stack']) {
        const e=document.querySelector(sel); if(!e) continue;
        const b=e.getBoundingClientRect();
        out[sel]=[Math.round(b.top),Math.round(b.bottom),Math.round(b.right)];
      }
      // 文字是否溢出画布
      const over=[...document.querySelectorAll('.copy *, .footnote')].filter(e=>{
        const b=e.getBoundingClientRect(); return b.bottom>900||b.right>1440||b.left<0;
      }).map(e=>(e.className||e.tagName)+':'+Math.round(e.getBoundingClientRect().bottom));
      out.over=over.slice(0,4);
      return out;
    });
    const bad = r.over.length || Object.values(r).some(v=>Array.isArray(v)&&v[1]>900);
    console.log((bad?'!! ':'   ')+f+' '+l, JSON.stringify(r));
  }
}
await b.close();

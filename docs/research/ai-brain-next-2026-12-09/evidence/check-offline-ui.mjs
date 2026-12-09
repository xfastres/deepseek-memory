// UI smoke test without a network or browser. Does not prove pixel layout.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const h=fs.readFileSync(new URL('../AI-Brain-产品与施工台.html',import.meta.url),'utf8');
const nodes=new Map();
const el=(options={})=>({
  textContent:'',children:[],...options,
  appendChild(child){this.children.push(child)},
  setAttribute(key,value){this[key]=value},
  addEventListener(event,handler){this[event]=handler},
});
for(const id of ['quote','fact','affect','review-data','evidence','architecture','decision','roadmap'])nodes.set(id,el());
nodes.get('review-data').textContent=h.match(/id="review-data" type="application\/json">([\s\S]+?)<\/script>/)[1];
const buttons=[...h.matchAll(/<button data-set="([^"]+)" data-value="([^"]+)"/g)]
  .map(([,set,value])=>el({dataset:{set,value}}));
vm.runInNewContext(h.match(/<script>\n([\s\S]*?)<\/script>/)[1],{
  document:{getElementById:id=>nodes.get(id),querySelectorAll:()=>buttons,createElement:()=>el()},
});
const text=id=>nodes.get(id).textContent;
assert.match(text('fact'),/恢复走时/);
const first=text('quote');
buttons[5].click();
assert.notEqual(text('quote'),first);
assert.match(text('fact'),/恢复走时/);
buttons[1].click();assert.match(text('fact'),/没有完成/);
buttons[2].click();assert.match(text('fact'),/已撤回/);assert.doesNotMatch(text('quote'),/钟/);
buttons[3].click();assert.match(text('fact'),/不读取/);
buttons[4].click();assert.match(text('fact'),/已撤回/);
assert.equal(nodes.get('roadmap').children.length,7);
assert.ok(nodes.get('evidence').children.length>=3);
assert.doesNotMatch(h,/<(?:script\s+src|link\s|img\s|iframe\s)|\bfetch\(/i);
console.log('PASS: history selection, model style, A/B control, withdrawal, roadmap and no external assets.');

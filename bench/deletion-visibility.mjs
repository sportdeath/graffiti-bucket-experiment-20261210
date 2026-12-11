import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';

const [configPath, mode, startArg] = process.argv.slice(2);
const cfg = JSON.parse(readFileSync(configPath,'utf8'));
const start = Number(startArg || Date.now());
const repository = 'sportdeath/graffiti-bucket-experiment-20261210';
const api = 'https://api.github.com/repos/' + repository;
const base = 'https://cdn.jsdelivr.net/';
const file = (ref, path) => 'gh/' + repository + '@' + ref + '/' + path;
const warm = base + file(cfg.branch,'warm.txt');
const bundle = base + 'combine/' + [file(cfg.branch,'warm.txt'),file(cfg.branch,'state.txt')].join(',');
const host = createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<title>CDN deletion observation</title>');});
await new Promise(resolve=>host.listen(0,'127.0.0.1',resolve));
let browser;

function properties(tag, text) {
  if(tag==='apiHead') {
    try{return {oid:JSON.parse(text)?.object?.sha};}catch{return {error:text.slice(0,110)};}
  }
  if(tag==='apiTree') {
    try{const o=JSON.parse(text);return {sha:o.sha,truncated:o.truncated,paths:o.tree?.map(e=>e.path),error:o.message};}
    catch{return {error:text.slice(0,110)};}
  }
  if(tag==='apiFile') {
    try{const o=JSON.parse(text);return {sha:o.sha,error:o.message};}catch{return {error:text.slice(0,110)};}
  }
  return {body:text.slice(0,190)};
}

async function round(offset) {
  await delay(Math.max(0,start+1000*offset-Date.now()));
  const context=await browser.newContext();
  try {
    const page=await context.newPage();
    await page.goto('http://127.0.0.1:'+host.address().port);
    const pre=mode==='before';
    const cases=[
      ['branchDefault',warm,'default'],
      ['branchNoCache',warm,'no-cache'],
      ['oldPinned',base+file(cfg.old,'warm.txt'),'default'],
      ['bundle',bundle,'default'],
      ['apiHead',api+'/git/ref/heads/'+cfg.branch,'no-cache'],
      ['apiFile',api+'/contents/warm.txt?ref='+cfg.branch,'no-cache'],
    ];
    if(!pre) cases.push(
      ['previouslyUnread',base+file(cfg.branch,'unread.txt'),'default'],
      ['newPinned',base+file(cfg.new,'warm.txt'),'default'],
      ['newPinnedControl',base+file(cfg.new,'state.txt'),'default'],
      ['apiTree',api+'/git/trees/'+cfg.new+'?recursive=1','no-cache']
    );
    for(const [tag,url,cache] of cases) {
      const requestedAt=(Date.now()-start)/1000;
      const x=await page.evaluate(async({url,cache})=>{
        try {
          const r=await fetch(url,{credentials:'omit',cache,signal:AbortSignal.timeout(12000)});
          const text=await r.text();
          const headers={};
          for(const k of ['age','cache-control','x-cache','x-jsd-version','x-jsd-version-type','x-ratelimit-remaining']) if(r.headers.get(k))headers[k]=r.headers.get(k);
          return {status:r.status,text,headers};
        }catch(e){return {status:0,text:String(e),headers:{}};}
      },{url,cache});
      console.log(JSON.stringify({round:offset,tag,requestedAt,receivedAt:(Date.now()-start)/1000,status:x.status,...properties(tag,x.text),headers:x.headers}));
    }
  }finally{await context.close();}
}
try{
  browser=await chromium.launch({headless:true});
  for(const offset of mode==='before'?[0]:[0,20,65])await round(offset);
}finally{await browser?.close();host.close();}

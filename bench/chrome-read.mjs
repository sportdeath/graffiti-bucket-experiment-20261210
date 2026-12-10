// Fresh browser profile, localhost origin, CORS enabled. No login or HTTP cache priming.
// Usage: node chrome-read.mjs fixture-oracle.json mode [concurrency] [count] [min-start-gap-ms] [ref]
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import fs from 'node:fs';
const [oracle,mode,cp='8',np='10000',gp='0',ref='main']=process.argv.slice(2);
const rows=JSON.parse(fs.readFileSync(oracle)).slice(0,Number(np)).map(({key,sha256,size,repo,path})=>({key,sha256,size,repo,path}));
const server=createServer((_,res)=>{res.writeHead(200,{'Content-Type':'text/html'});res.end('<title>GitHub bucket benchmark</title>');});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
try {
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext(), page=await context.newPage();
  const status={}, cache={}, protocol={};let retryAfter;
  const cdp=await context.newCDPSession(page);await cdp.send('Network.enable');
  cdp.on('Network.responseReceived',({response:r})=>{
    if(!r.url.startsWith('https://raw.githubusercontent.com/')) return;
    for(const [counts,k] of [[status,r.status],[cache,r.headers['x-cache']??'unknown'],[protocol,r.protocol]]) counts[k]=(counts[k]??0)+1;
    if(r.status===429||r.status===403) retryAfter=r.headers['retry-after']??null;
  });
  page.on('console',m=>{if(m.type()==='info') console.error(m.text());});
  await page.goto('http://127.0.0.1:'+server.address().port);
  const result=await page.evaluate(async({rows,mode,cp,gp,ref})=>{
    const base='https://raw.githubusercontent.com/'+rows[0].repo+'/';
    const wanted=new Map(rows.map(r=>[r.key,r])), seen=new Set(), enc=new TextDecoder();
    const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
    const digest=async b=>hex(await crypto.subtle.digest('SHA-256',b));
    const t0=performance.now(), errors=[], responseStatus={}; let bytes=0, firstMs, nget=0, next=0, nextStart=t0;
    const verify=async(key,value)=>{
      const r=wanted.get(key); if(!r) return;
      if(value.length!==r.size || (await digest(value))!==r.sha256 || seen.has(key)) throw Error('wrong or duplicate object '+key);
      seen.add(key);firstMs??=performance.now()-t0;
      if(seen.size%2000===0)console.info('verified '+seen.size);
    };
    async function get(path,limit,range) {
      const res=await fetch(base+path,{credentials:'omit',headers:range?{Range:range}:{},signal:AbortSignal.timeout(30000)});
      nget++;responseStatus[res.status]=(responseStatus[res.status]??0)+1;
      if(res.status!==(range?206:200)){await res.body?.cancel();throw Error('HTTP '+res.status+' '+path);}
      const reader=res.body.getReader(); let count=0, chunks=[];
      for(;;){const {done,value}=await reader.read();if(done)break;count+=value.length;if(count>limit){await reader.cancel();throw Error('oversize');}chunks.push(value);}
      bytes+=count; const b=new Uint8Array(count);let pos=0;for(const c of chunks){b.set(c,pos);pos+=c.length;}return b;
    }
    async function parse(b){
      const pending=[];
      for(let p=0;p<b.length;){if(p+18>b.length)throw Error('bad header'); const k=hex(b.subarray(p,p+16)); const len=(b[p+16]<<8)+b[p+17];p+=18;
        if(p+len>b.length || len>=32768)throw Error('bad record');
        if(wanted.has(k))pending.push(verify(k,b.subarray(p,p+len)));p+=len;
        if(pending.length>=64){await Promise.all(pending);pending.length=0;}
      }await Promise.all(pending);
    }
    async function group(work){
      async function worker(){while(!errors.length&&next<work.length){const f=work[next++],when=nextStart;nextStart=Math.max(performance.now(),nextStart)+gp;
        if(when>performance.now()) await new Promise(r=>setTimeout(r,when-performance.now()));
        if(errors.length)break;try{await f();}catch(e){errors.push(String(e));}}}
      await Promise.all(Array.from({length:cp},worker));
    }
    try {
      if(mode==='loose') await group(rows.map(r=>async()=>verify(r.key,await get(ref+'/'+r.path,r.size))));
      else if(mode==='blocks') {
        const m=JSON.parse(enc.decode(await get(ref+'/manifest.json',65536)));
        const prefixes=[...new Set(rows.map(r=>r.key.slice(0,2)))];
        await group(prefixes.map(prefix=>async()=>{const {sha256,size}=m[prefix];if(size>524288)throw Error('block cap');const b=await get(ref+'/blocks/'+sha256+'.bin',size);
          if(b.length!==size || await digest(b)!==sha256)throw Error('bad block');await parse(b);}));
      } else if(mode==='snapshot') {
        await parse(await get(ref+'/snapshot.bin',40000000));
      } else if(mode==='indexed') {
        const index=await get(ref+'/offsets.bin',300000), view=new DataView(index.buffer), ranges=[];
        if(index.length%22!==0) throw Error('bad index length');
        for(let p=0;p<index.length;p+=22){
          const key=hex(index.subarray(p,p+16)), row=wanted.get(key);
          if(!row) continue;
          const start=view.getUint32(p+16), length=view.getUint16(p+20);
          if(length!==row.size) throw Error('wrong size in index');
          ranges.push([start,start+18+length-1]);
        }
        ranges.sort((a,b)=>a[0]-b[0]); const groups=[];
        for(const [s,e] of ranges){
          const g=groups.at(-1);
          if(g && s-g[1]-1<=8192 && e-g[0]+1<=262144) g[1]=e;
          else groups.push([s,e]);
        }
        await group(groups.map(([s,e])=>async()=>{
          const b=await get(ref+'/snapshot.bin',e-s+1,'bytes='+s+'-'+e);
          if(b.length!==e-s+1)throw Error('short range');await parse(b);
        }));
      } else if(mode==='ranges'){
        const ranges=JSON.parse(enc.decode(await get(ref+'/ranges.json',8192)));
        const prefixes=[...new Set(rows.map(r=>parseInt(r.key.slice(0,2),16)>>3))];
        await group(prefixes.map(i=>async()=>{const [start,end,sha]=ranges[i];if(end-start>=2000000)throw Error('range cap');
          const b=await get(ref+'/snapshot.bin',end-start+1,'bytes='+start+'-'+end);
          if(b.length!==end-start+1||await digest(b)!==sha)throw Error('bad range');await parse(b);}));
      }else throw Error('unknown mode');
    } catch(e){errors.push(String(e));}
    return {mode,wanted:rows.length,ok:seen.size,bytes,nget,firstMs,seconds:(performance.now()-t0)/1000,responseStatus,errors};
  },{rows,mode,cp:Number(cp),gp:Number(gp),ref});
  console.log(JSON.stringify({...result,concurrency:Number(cp),minStartGapMs:Number(gp),ref,cdpStatus:status,edgeCache:cache,protocol,retryAfter}));
  if(result.ok!==rows.length||result.errors.length)process.exitCode=1;
} finally {await browser?.close();server.close();}

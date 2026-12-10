// One anonymous query against the fixed public experiment. No retries.
// Usage: node chrome-concurrency.mjs oracle.json commit [all|parallelism] [count]
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
const [file, ref, limit='all', count='10000'] = process.argv.slice(2);
if (!/^[\da-f]{40}$/.test(ref) || !(limit==='all'||/^[1-9]\d*$/.test(limit))) throw Error('expected commit and concurrency');
const rows=JSON.parse(readFileSync(file)).slice(0,Math.min(10000,Number(count))).map(({path,size,sha256})=>({path,size,sha256}));
const server=createServer((_,r)=>{r.writeHead(200,{'Content-Type':'text/html'});r.end('<title>Raw file concurrency benchmark</title>');});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
let browser;
const inc=(o,k)=>o[k]=(o[k]??0)+1;
try {
  browser=await chromium.launch({headless:true});
  const context=await browser.newContext(),page=await context.newPage(),cdp=await context.newCDPSession(page);
  await cdp.send('Network.enable');
  const prefix='https://raw.githubusercontent.com/sportdeath/graffiti-bucket-experiment-20261210/'+ref+'/';
  const ids=new Set(),failures={},statuses={},edge={},protocol={},connections=new Set(),starts=new Map(),intervals=[];
  cdp.on('Network.requestWillBeSent',e=>{if(e.request.url.startsWith(prefix)) ids.add(e.requestId);});
  cdp.on('Network.responseReceived',e=>{
    if(!ids.has(e.requestId))return;
    const r=e.response;inc(statuses,r.status);inc(edge,r.headers['x-cache']??'unknown');inc(protocol,r.protocol);
    connections.add(r.connectionId);
    if(r.timing?.sendStart>=0)starts.set(e.requestId,r.timing.requestTime+r.timing.sendStart/1000);
  });
  cdp.on('Network.loadingFailed',e=>{if(ids.has(e.requestId))inc(failures,e.errorText);});
  cdp.on('Network.loadingFinished',e=>{if(starts.has(e.requestId)) intervals.push([starts.get(e.requestId),e.timestamp]);});
  await page.goto('http://127.0.0.1:'+server.address().port);
  const result=await page.evaluate(async({rows,prefix,limit})=>{
    const begin=performance.now(), verifiedAt={},errors={},status={},ctrl=new AbortController();
    const stop=setTimeout(()=>ctrl.abort(new Error('180s run deadline')),180000);
    const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
    let verified=0,called=0,lastIssuedMs=0,lastVerifiedMs=0,bytes=0,rateLimit=null,netErrors=0;
    async function read(row) {
      called++; lastIssuedMs=performance.now()-begin;
      try {
        const r=await fetch(prefix+row.path,{credentials:'omit',signal:ctrl.signal});
        status[r.status]=(status[r.status]??0)+1;
        if(r.status===403||r.status===429){rateLimit=r.status;ctrl.abort();throw Error('HTTP '+r.status);}
        if(!r.ok)throw Error('HTTP '+r.status);
        const reader=r.body.getReader(),chunks=[];let n=0;
        while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>row.size){await reader.cancel();throw Error('oversize');}chunks.push(value);}
        const data=new Uint8Array(n);let i=0;for(const b of chunks){data.set(b,i);i+=b.length;}
        if(n!==row.size||hex(await crypto.subtle.digest('SHA-256',data))!==row.sha256)throw Error('length or digest mismatch');
        bytes+=n;verified++;lastVerifiedMs=performance.now()-begin;
        if([1,100,1000,5000,10000].includes(verified))verifiedAt[verified]=lastVerifiedMs;
      }catch(e){const msg=e.name+': '+e.message;errors[msg]=(errors[msg]??0)+1;netErrors++;}
    }
    if(limit==='all')await Promise.all(rows.map(read));
    else{let next=0;async function worker(){while(next<rows.length&&!ctrl.signal.aborted)await read(rows[next++]);}await Promise.all(Array.from({length:Number(limit)},worker));}
    clearTimeout(stop);
    return {wanted:rows.length,called,verified,bytes,netErrors,lastIssuedMs,lastVerifiedMs,verifiedAtMs:verifiedAt,seconds:(performance.now()-begin)/1000,status,rateLimit,errors};
  },{rows,prefix,limit});
  await cdp.send('Runtime.evaluate',{expression:'0'});
  const events=intervals.flatMap(([s,e])=>[[s,1],[e,-1]]).sort((a,b)=>a[0]-b[0]||a[1]-b[1]);
  let overlap=0,peak=0;for(const [,v] of events){overlap+=v;peak=Math.max(peak,overlap);}
  console.log(JSON.stringify({ref,concurrency:limit,browser:browser.version(),...result,cdp:{requests:ids.size,failures,statuses,edge,protocol,connections:connections.size,timedResponses:intervals.length,peakSendStartToFinish:peak}}));
} finally {await browser?.close();server.close();}

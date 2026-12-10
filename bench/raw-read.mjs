// Node 22+. No credentials, no disk cache, one HTTP/2 connection, bounded concurrency.
// Input is a JSON array of {repo,ref,path,sha256,size} from a trusted local fixture.
import http2 from 'node:http2';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
const [file, cp='8', np='128', gap='0'] = process.argv.slice(2);
const rows=JSON.parse(readFileSync(file,'utf8')).slice(0,Number(np)), concurrency=Number(cp);
const t0=performance.now(), client=http2.connect('https://raw.githubusercontent.com');
let next=0, halt=false, bytes=0, ok=0, first=null, nextStart=t0;
const elapsed=[], headers={}, statuses={}, caches={}, errors=[];
function get(row) {
  return new Promise((resolve,reject)=>{
    const start=performance.now(), hash=createHash('sha256');
    const request=client.request({':path':'/'+[row.repo,row.ref,row.path.split('/').map(encodeURIComponent).join('/')].join('/'),'origin':'https://graffiti.garden'});
    let status=0,n=0;
    request.setTimeout(20000,()=>request.destroy(new Error('read timed out')));
    request.on('response',h=>{
      status=Number(h[':status']); statuses[status]=(statuses[status]??0)+1;
      const cache=h['x-cache']??'unknown'; caches[cache]=(caches[cache]??0)+1;
      if(!Object.keys(headers).length) for(const k of ['cache-control','access-control-allow-origin','accept-ranges','x-ratelimit-remaining','x-served-by']) headers[k]=h[k]??null;
      if(status!==200) {halt=true; request.resume();}
    });
    request.on('data',b=>{n+=b.length;if(n>row.size && status===200) request.destroy(new Error('oversize'));hash.update(b);});
    request.on('error',reject);
    request.on('end',()=>{
      if(status!==200 || n!==row.size || hash.digest('hex')!==row.sha256) return reject(new Error('status, length or digest mismatch: '+status+' '+row.path));
      bytes+=n; ok++; const now=performance.now();elapsed.push(now-start);first??=now-t0;resolve();
    });
    request.end();
  });
}
async function worker(){
  while(!halt && next<rows.length) {
    const row=rows[next++]; const startAt=nextStart;nextStart=Math.max(performance.now(),nextStart)+Number(gap);
    if(startAt>performance.now()) await new Promise(r=>setTimeout(r,startAt-performance.now()));
    if(halt) break;
    try {await get(row);} catch(e){errors.push(String(e));halt=true;}
  }
}
await Promise.all(Array.from({length:concurrency},worker));
const seconds=(performance.now()-t0)/1000;client.close();elapsed.sort((a,b)=>a-b);
const pct=p=>elapsed[Math.max(0,Math.ceil(elapsed.length*p)-1)]??null;
console.log(JSON.stringify({file,concurrency,minStartGapMs:Number(gap),wanted:rows.length,ok,seconds,bytes,firstMs:first,p50Ms:pct(.5),p95Ms:pct(.95),statuses,caches,headers,errors}));
if(ok!==rows.length) process.exitCode=1;

// Each file comes from a different public repository owner. Expected package UUIDs
// are supplied independently by the pinned Julia General registry, not by the file.
import http2 from 'node:http2';
import {readFileSync} from 'node:fs';
const inputs=JSON.parse(readFileSync(process.argv[2],'utf8'));
const client=http2.connect('https://raw.githubusercontent.com');const t=performance.now();
let next=0,bytes=0,ok=0,stopped=false;const statuses={},mismatches=[],failures=[],caches={};
async function get(r){await new Promise((resolve,reject)=>{
  const req=client.request({':path':'/'+r.repo+'/HEAD/Project.toml'});const c=[];let status,n=0;
  req.setTimeout(10000,()=>req.destroy(new Error('timeout')));
  req.on('response',h=>{status=h[':status'];statuses[status]=(statuses[status]??0)+1;const cache=h['x-cache']??'unknown';caches[cache]=(caches[cache]??0)+1;
    if(status===403||status===429)stopped=true;});
  req.on('data',b=>{n+=b.length;if(n>131072)req.destroy(new Error('oversize'));else c.push(b);});
  req.on('end',()=>{bytes+=n;if(status===200&&Buffer.concat(c).toString().includes(r.uuid)){ok++}else mismatches.push({repo:r.repo,status});resolve();});
  req.on('error',reject);req.end();
});}
async function worker(){while(!stopped&&next<inputs.length){const r=inputs[next++];try{await get(r);}catch(e){failures.push(String(e));stopped=true;}}}
await Promise.all(Array.from({length:8},worker));client.close();
console.log(JSON.stringify({owners:inputs.length,requests:next,verifiedUUIDs:ok,bytes,seconds:(performance.now()-t)/1000,statuses,caches,mismatches,failures}));

import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const [oracle, probeLog, revision='1bfab78e57c4777da5acdd59ec0981bc3713183c', mode='all'] = process.argv.slice(2);
if (!/^[0-9a-f]{40}$/.test(revision)) throw Error('Expected a commit SHA');
const rows = JSON.parse(readFileSync(oracle, 'utf8')).slice(0,128);
const results = readFileSync(probeLog, 'utf8').trim().split('\n').map(JSON.parse);
const manifests = results.find(result => result.test === 'Distinct-owner manifests');
const server = createServer((req,res) => { res.setHeader('Content-Type','text/html'); res.end('<title>Combine comparison</title>'); });
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
let browser;
const sha = value => createHash('sha256').update(value).digest('hex');
const combined = 'https://cdn.jsdelivr.net/combine/';
try {
  browser = await chromium.launch({headless:true});
  async function run(name, urls, check) {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      await page.goto('http://127.0.0.1:'+server.address().port);
      const result = await page.evaluate(async urls => {
        const start=performance.now();
        const values=await Promise.all(urls.map(async url=>{
          const r=await fetch(url,{credentials:'omit',signal:AbortSignal.timeout(30000)});
          return {status:r.status,bytes:Array.from(new Uint8Array(await r.arrayBuffer()))};
        }));
        return {ms:performance.now()-start,values};
      },urls);
      const bodies=result.values.map(v=>Buffer.from(v.bytes));
      const statuses=result.values.map(v=>v.status);
      const passed=statuses.every(status=>status===200);
      const data={name, requests:urls.length, urlBytes:Math.max(...urls.map(u=>Buffer.byteLength(u))), statuses,
        ms:Math.round(result.ms), bytes:bodies.reduce((s,b)=>s+b.length,0),
        verified:passed ? check(bodies) : 0, error:passed?undefined:bodies[statuses.findIndex(s=>s!==200)].toString('utf8').slice(0,240)};
      console.log(JSON.stringify(data));
      return data;
    } catch (error) {
      const result = {name, requests:urls.length, urlBytes:Math.max(...urls.map(u=>Buffer.byteLength(u))),
        verified:0, browserError:String(error).split('\n')[0]};
      console.log(JSON.stringify(result));
      return result;
    } finally {await context.close();}
  }
  const paths=manifests.url.slice(combined.length).split(',');
  if(mode !== 'encoded-only') {
    await run('16 distinct owners, individual repeat',paths.map(path=>'https://cdn.jsdelivr.net/'+path),
    bodies=>bodies.filter((b,i)=>sha(b)===manifests.controls[i].sha256).length);
  await run('16 distinct owners, combined repeat',[manifests.url],
    ([body])=>sha(body)===manifests.bundle.sha256?paths.length:0);
  }
  const prefix='gh/sportdeath/graffiti-bucket-experiment-20261210@'+revision+'/encoded/';
  for(const count of [16,32,64,128]){
    const entries=rows.slice(0,count);
    const url=combined+entries.map(r=>prefix+r.key+'.txt').join(',');
    const r=await run('Base64 batch of '+count,[url],([body])=>{
      const records=body.toString('ascii').split('\n\n');
      if(records.length!==count) return 0;
      return records.filter((record,i)=>{
        const value=Buffer.from(record,'base64');
        return value.length===entries[i].size && sha(value)===entries[i].sha256;
      }).length;
    });
    if(r.verified!==count) break;
  }
} finally {await browser?.close();server.close();}

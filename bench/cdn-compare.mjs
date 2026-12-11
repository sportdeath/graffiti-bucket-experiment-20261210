// One signed-out Chromium query using the same oracle and immutable revision on both hosts.
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
const [oracle, host, ref, countArg='10000', concurrencyArg='128', policy='stop']=process.argv.slice(2);
const repo='sportdeath/graffiti-bucket-experiment-20261210';
const origins={
  jsdelivr:'https://cdn.jsdelivr.net/gh/'+repo+'@'+ref+'/',
  raw:'https://raw.githubusercontent.com/'+repo+'/'+ref+'/',
};
if (!origins[host] || !/^[a-f0-9]{40}$/.test(ref)) throw Error('Invalid host or revision');
const count=Number(countArg), concurrency=Number(concurrencyArg);
if (!(count>=1 && count<=10000 && concurrency>=1 && concurrency<=128)) throw Error('Invalid count or concurrency');
const rows=JSON.parse(readFileSync(oracle)).slice(0,count).map(({path,size,sha256})=>({path,size,sha256}));
const server=createServer((req,res)=>{res.setHeader('Content-Type','text/html');res.end('<title>Storage download benchmark</title>');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try {
  browser=await chromium.launch({headless:true});
  const page=await browser.newPage(), cdp=await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  const protocols={},statuses={},headers={},connectionIds=new Set(),failures={};
  function increment(counts,key){counts[key]=(counts[key]??0)+1;}
  cdp.on('Network.responseReceived',({response})=>{
    if (!response.url.startsWith(origins[host])) return;
    increment(protocols,response.protocol);increment(statuses,response.status);connectionIds.add(response.connectionId);
    const normalized=Object.fromEntries(Object.entries(response.headers).map(([key,value])=>[key.toLowerCase(),value]));
    for(const key of ['alt-svc','cf-cache-status','x-cache','x-jsd-cache','x-jsd-version-type','server','access-control-allow-origin']){
      if(normalized[key]) increment(headers[key]??={},normalized[key]);
    }
  });
  cdp.on('Network.loadingFailed',({errorText})=>increment(failures,errorText));
  await page.goto('http://127.0.0.1:'+server.address().port);
  const result=await page.evaluate(async({rows,prefix,concurrency,policy})=>{
    const start=performance.now(), milestones={},ctrl=new AbortController();
    const timer=setTimeout(()=>ctrl.abort(new Error('180-second deadline')),180000);
    let issued=0,verified=0,bytes=0,firstError=null,consecutiveTransient=0;
    const transientStatusCounts={},retryRows=[];
    async function read(row,firstPass=true){
      issued++;
      try {
        const response=await fetch(prefix+row.path,{credentials:'omit',signal:ctrl.signal});
        if(!response.ok){
          const message='HTTP '+response.status+' '+(await response.text()).slice(0,300);
          if(policy==='retry-transient' && (response.status===404 || response.status>=500)){
            transientStatusCounts[response.status]=(transientStatusCounts[response.status]??0)+1;
            firstError??={path:row.path,message};
            if(++consecutiveTransient>=32)ctrl.abort();
            if(firstPass)retryRows.push(row);
            return;
          }
          throw Error(message);
        }
        consecutiveTransient=0;
        const value=await response.arrayBuffer();
        if(value.byteLength!==row.size)throw Error('size mismatch');
        const digest=await crypto.subtle.digest('SHA-256',value);
        const hex=Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
        if(hex!==row.sha256)throw Error('digest mismatch');
        bytes+=value.byteLength;verified++;
        if([1,100,1000,5000,10000].includes(verified))milestones[verified]=performance.now()-start;
      }catch(error){
        firstError??={path:row.path,message:String(error)};ctrl.abort();
      }
    }
    // Check reachability, supported file type and integrity before starting the fan-out.
    await read(rows[0]);
    let next=1;
    async function worker(){while(!ctrl.signal.aborted && next<rows.length) await read(rows[next++]);}
    await Promise.all(Array.from({length:Math.min(concurrency,rows.length-1)},worker));
    const firstPass={seconds:(performance.now()-start)/1000,verified,transientStatusCounts:{...transientStatusCounts}};
    let retries=0;
    if(retryRows.length && !ctrl.signal.aborted){
      await new Promise(r=>setTimeout(r,1000));
      let retryIndex=0;
      async function retryWorker(){
        while(!ctrl.signal.aborted && retryIndex<retryRows.length){retries++;await read(retryRows[retryIndex++],false);}
      }
      await Promise.all(Array.from({length:Math.min(8,retryRows.length)},retryWorker));
    }
    clearTimeout(timer);
    return {firstPass,retries,issued,verified,bytes,seconds:(performance.now()-start)/1000,milestonesMs:milestones,firstError};
  },{rows,prefix:origins[host],concurrency,policy});
  await cdp.send('Runtime.evaluate',{expression:'0'});
  console.log(JSON.stringify({host,ref,count,concurrency,policy,browser:browser.version(),...result,protocols,statuses,headers,connections:connectionIds.size,failures}));
  if(result.verified!==rows.length)process.exitCode=1;
} finally {await browser?.close();server.close();}

"""One authenticated GraphQL POST. No credentials are used by the hypothetical end reader."""
import hashlib,json,pathlib,subprocess,sys,time
rows=json.loads(pathlib.Path(sys.argv[1]).read_text())[:int(sys.argv[2])]
parts=[]
for i,r in enumerate(rows):
    owner,repo=r['repo'].split('/')
    parts.append('r%d:repository(owner:%s,name:%s){object(expression:"HEAD:Project.toml"){... on Blob {oid byteSize text}}}'%(i,json.dumps(owner),json.dumps(repo)))
query='query {'+' '.join(parts)+' rateLimit{cost}}'
payload=json.dumps({'query':query}).encode(); t=time.perf_counter()
run=subprocess.run(['gh','api','graphql','--input','-'],input=payload,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=25)
sec=time.perf_counter()-t
data=json.loads(run.stdout); d=data.get('data') or {}; full=0; bytes_=0; missing=[]
for i,r in enumerate(rows):
    obj=(d.get('r%d'%i) or {}).get('object') or {}
    txt=obj.get('text')
    if txt is None:missing.append(r['repo']);continue
    raw=txt.encode(); b=len(raw)
    if r['uuid'] in txt and b==obj['byteSize'] and hashlib.sha1(b'blob %d\0'%b+raw).hexdigest()==obj['oid']:
        full+=1;bytes_+=b
    else:missing.append(r['repo'])
print(json.dumps(dict(requests=1,owners=len(rows),seconds=sec,verifiedFileBodies=full,bodyBytes=bytes_,missingOrMismatched=missing,errors=[e.get('type',e.get('message','unknown')) for e in data.get('errors',[])][:10],reportedCost=(d.get('rateLimit') or {}).get('cost'),requestBytes=len(payload),jsonResponseBytes=len(run.stdout))))

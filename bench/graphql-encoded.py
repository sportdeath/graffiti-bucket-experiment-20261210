"""Fetch 128 encoded binary values and a second owner's text file in one authenticated request."""
import base64,hashlib,json,pathlib,subprocess,sys,time
rows=json.loads(pathlib.Path(sys.argv[1]).read_text())[:128]
fields=['v%d:object(expression:"d2670e990fecec2fc645b4b07372e6270a9a2352:encoded/%s.txt"){... on Blob {text}}'%(i,r['key']) for i,r in enumerate(rows)]
query='query {a:repository(owner:"sportdeath",name:"graffiti-bucket-experiment-20261210"){'+ ' '.join(fields)+'} b:repository(owner:"github",name:"gitignore"){object(expression:"HEAD:Go.gitignore"){... on Blob {text}}} rateLimit{cost}}'
t=time.perf_counter();res=subprocess.run(['gh','api','graphql','--input','-'],input=json.dumps({'query':query}).encode(),stdout=subprocess.PIPE,check=True,timeout=20)
d=json.loads(res.stdout)['data'];assert d['b']['object']['text']
for i,r in enumerate(rows):
    b=base64.b64decode(d['a']['v%d'%i]['text'],validate=True)
    assert len(b)==r['size'] and hashlib.sha256(b).hexdigest()==r['sha256']
print(json.dumps(dict(seconds=time.perf_counter()-t,requests=1,repos=2,verified=len(rows),payloadBytes=sum(r['size'] for r in rows),jsonResponseBytes=len(res.stdout),points=d['rateLimit']['cost'])))

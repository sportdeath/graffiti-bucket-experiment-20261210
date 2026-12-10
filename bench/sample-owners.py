"""Select distinct public owners and expected package UUIDs from a pinned Julia registry archive."""
import json,random,tarfile,tomllib,urllib.parse,sys
samples=[]
with tarfile.open(sys.argv[1],'r|gz') as tar:
    for e in tar:
        if not e.isfile() or not e.name.endswith('/Package.toml'):continue
        r=tomllib.loads(tar.extractfile(e).read().decode())
        u=urllib.parse.urlparse(r.get('repo',''))
        if u.hostname!='github.com' or 'subdir' in r:continue
        repo=u.path.strip('/').removesuffix('.git')
        if len(repo.split('/'))==2:samples.append(dict(repo=repo,uuid=r['uuid']))
random.Random(20261210).shuffle(samples); seen=set(); selected=[]
for item in samples:
    owner=item['repo'].split('/')[0].lower()
    if owner in seen:continue
    selected.append(item);seen.add(owner)
    if len(selected)==int(sys.argv[2]):break
print(json.dumps(selected,indent=2))

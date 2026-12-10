"""Index regular files directly from the two pinned archives, without extracting them."""
import hashlib, json, pathlib, random, sys, tarfile, time
root = pathlib.Path(sys.argv[1])
def load(name, repo, suffix):
    ref = (root / (name + '-sha')).read_text().strip()
    result = []
    tick = time.perf_counter()
    with tarfile.open(root / (name + '.tar.gz'), 'r|gz') as archive:
        for entry in archive:
            path = entry.name.partition('/')[2]
            if entry.isfile() and path.endswith(suffix) and 0 < entry.size < 32768:
                data = archive.extractfile(entry).read()
                oid = hashlib.sha1(b'blob %d\0' % len(data) + data).hexdigest()
                result.append(dict(repo=repo,ref=ref,path=path,size=len(data),sha256=hashlib.sha256(data).hexdigest(),oid=oid))
    print(name,len(result),round(time.perf_counter()-tick,3),'seconds to scan and hash')
    random.Random(77).shuffle(result)
    return result
j = load('julia','JuliaRegistries/General','/Package.toml')
g = load('ignore','github/gitignore','.gitignore')
for name,records in [('public-same',j[:128]),('public-mixed',[r for pair in zip(j[128:192],g[:64]) for r in pair]),('public-10k',j[:10000])]:
    (root / (name+'.json')).write_text(json.dumps(records))
    print(name,len(records),sum(x['size'] for x in records))

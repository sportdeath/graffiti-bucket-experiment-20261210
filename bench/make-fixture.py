"""Generate only synthetic files, plus the expected hashes outside the fixture."""
import hashlib,json,pathlib,random,struct,sys
base=pathlib.Path(sys.argv[1]); base.mkdir(parents=True,exist_ok=True)
target=base/'fixture'; oracle_only='--oracle-only' in sys.argv[2:]
if not oracle_only: target.mkdir()
rng=random.Random(20261210); blocks=[bytearray() for i in range(256)]; rows=[]
repo='sportdeath/graffiti-bucket-experiment-20261210'
sizes=[512]*10+[2048]*6+[8192]*3+[30720]
for i in range(10000):
    key=rng.randbytes(16); prefix=key[0]; name=key.hex()
    data=rng.randbytes(sizes[i%20]); path=f'objects/{prefix:02x}/{name}.bin'
    if not oracle_only:
        p=target/path; p.parent.mkdir(exist_ok=True,parents=True);p.write_bytes(data)
    blocks[prefix].extend(key+struct.pack('>H',len(data))+data)
    rows.append(dict(repo=repo,ref='main',key=name,path=path,size=len(data),sha256=hashlib.sha256(data).hexdigest(),oid=hashlib.sha1(b'blob %d\0'%len(data)+data).hexdigest()))
(base/'synthetic.json').write_text(json.dumps(rows,separators=(',',':')))
if oracle_only: sys.exit(0)
(target/'blocks').mkdir(); manifest={}
for i,b in enumerate(blocks):
    sha=hashlib.sha256(b).hexdigest(); (target/f'blocks/{sha}.bin').write_bytes(b)
    manifest[f'{i:02x}']={'sha256':sha,'size':len(b)}
(target/'manifest.json').write_text(json.dumps(manifest,separators=(',',':')))
(target/'README.md').write_text('# Graffiti bucket experiment\n\nDisposable public benchmark. The 10,000 deterministic pseudorandom binary objects are synthetic. Both layouts contain the same bytes. Each of the 256 blocks contains a sequence of 16-byte keys, 2-byte big-endian lengths and byte values.\n')
print('objects',len(rows),'bytes',sum(r['size'] for r in rows),'blocks',len(blocks),'block min/max',min(map(len,blocks)),max(map(len,blocks)),flush=True)

"""Write a monolithic version of the same byte records and offsets for 32 ranges."""
import hashlib,json,pathlib,sys
root=pathlib.Path(sys.argv[1]); manifest=json.loads((root/'manifest.json').read_text())
ranges=[]
with (root/'snapshot.bin').open('wb') as f:
    for i in range(32):
        b=b''.join((root/('blocks/'+manifest[f'{j:02x}']['sha256']+'.bin')).read_bytes() for j in range(i*8,i*8+8))
        s=f.tell(); f.write(b); ranges.append([s,f.tell()-1,hashlib.sha256(b).hexdigest()])
(root/'ranges.json').write_text(json.dumps(ranges,separators=(',',':')))

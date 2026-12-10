"""Request a group of known blob OIDs in one anonymous Git protocol v2 read.
Uses curl and git. Never sends credentials or mutates any GitHub repository.
"""
import hashlib, json, os, pathlib, re, subprocess, sys, tempfile, time
def pkt(s):
    data=s.encode()
    return ('%04x' % (len(data)+4)).encode()+data
rows=json.loads(pathlib.Path(sys.argv[1]).read_text())[:int(sys.argv[2])]
assert rows and len({r['repo'] for r in rows})==1
repo=rows[0]['repo']
assert re.fullmatch(r'[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+',repo)
oids=list(dict.fromkeys(r['oid'] for r in rows))
assert all(re.fullmatch(r'[0-9a-f]{40}',x) for x in oids)
req=pkt('command=fetch\n')+b'0001'+pkt('no-progress\n')+b''.join(pkt('want '+oid+'\n') for oid in oids)+pkt('done\n')+b'0000'
with tempfile.TemporaryDirectory() as d:
    d=pathlib.Path(d)
    tick=time.perf_counter()
    q=subprocess.run(['curl','-qfsS','--max-time','100','--max-filesize','200000000','-H','Origin: https://graffiti.garden','-H','Git-Protocol: version=2','-H','Content-Type: application/x-git-upload-pack-request','-H','Accept: application/x-git-upload-pack-result','--data-binary','@-','-D',str(d/'headers'),'-w','%{http_code} %{time_starttransfer} %{time_total}','-o',str(d/'response'),'https://github.com/'+repo+'.git/git-upload-pack'],input=req,stdout=subprocess.PIPE)
    print('curl',q.returncode,q.stdout.decode(),flush=True)
    hdr=(d/'headers').read_text()
    print('\n'.join(x for x in hdr.splitlines() if x.startswith('HTTP/') or 'access-control' in x.lower()))
    if q.returncode: sys.exit(q.returncode)
    data=(d/'response').read_bytes(); wire=len(data)
    pos=0; pack=bytearray()
    while pos<len(data):
        length=int(data[pos:pos+4],16);pos+=4
        if length<4: continue
        payload=data[pos:pos+length-4];pos+=length-4
        if payload[:1]==b'\x01': pack.extend(payload[1:])
        elif payload.startswith((b'ERR',b'\x03')): sys.exit(repr(payload[:300]))
    assert pack[:4]==b'PACK', repr(data[:160])
    env={**os.environ,'GIT_CONFIG_NOSYSTEM':'1','GIT_CONFIG_GLOBAL':os.devnull}
    def git(*args,**kw):
        return subprocess.run(['git',*args],cwd=d,env=env,check=True,stdout=subprocess.PIPE,**kw).stdout
    git('init','--bare','-q');git('index-pack','--stdin',input=pack)
    raw=git('cat-file','--batch',input=('\n'.join(r['oid'] for r in rows)+'\n').encode())
    pos=0;logical=0
    for r in rows:
        end=raw.index(b'\n',pos)
        assert raw[pos:end]==('%s blob %d' % (r['oid'],r['size'])).encode()
        b=raw[end+1:end+1+r['size']];pos=end+2+r['size'];logical+=len(b)
        assert hashlib.sha256(b).hexdigest()==r['sha256']
    print(json.dumps(dict(repo=repo,requested=len(rows),uniqueOids=len(oids),logicalBytes=logical,responseBytes=wire,requestBytes=len(req),verified=len(rows),totalSeconds=time.perf_counter()-tick)))

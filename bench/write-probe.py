"""Opt-in network mutation. Add then delete ONLY 64 generated probe files in the named disposable repo."""
import base64,hashlib,json,pathlib,secrets,subprocess,sys,time
repo='sportdeath/graffiti-bucket-experiment-20261210'
if sys.argv[1:]!=['--write',repo]: sys.exit('Require --write '+repo)
def gh(*args,body=None):
    return json.loads(subprocess.run(['gh','api',*args],input=None if body is None else json.dumps(body).encode(),check=True,stdout=subprocess.PIPE).stdout)
start=gh('repos/'+repo+'/git/ref/heads/main')['object']['sha']
run=secrets.token_hex(6)
files=[{'path':f'write-probe/{run}-{i:02d}.bin','contents':base64.b64encode(secrets.token_bytes(2048)).decode()} for i in range(64)]
query='mutation($input:CreateCommitOnBranchInput!){createCommitOnBranch(input:$input){commit{oid}}}'
def commit(head,changes,msg):
    body={'query':query,'variables':{'input':{'branch':{'repositoryNameWithOwner':repo,'branchName':'main'},'expectedHeadOid':head,'message':{'headline':msg},'fileChanges':changes}}}
    tick=time.perf_counter(); obj=gh('graphql','--input','-',body=body);seconds=time.perf_counter()-tick
    sha=obj['data']['createCommitOnBranch']['commit']['oid']
    print(json.dumps(dict(operation=msg,files=64,jsonBytes=len(json.dumps(body).encode()),seconds=seconds,commit=sha)),flush=True)
    return sha
def probe(ref,cache):
    url=f'https://raw.githubusercontent.com/{repo}/{ref}/'+files[0]['path']
    cmd=['curl','-qsS','--max-time','15','-i']
    if cache: cmd+=['-H','Cache-Control: no-cache']
    tick=time.perf_counter(); raw=subprocess.check_output(cmd+[url]);headers,data=raw.split(b'\r\n\r\n',1); status=int(headers.splitlines()[0].split()[1])
    isOriginal=data==base64.b64decode(files[0]['contents'])
    print(json.dumps(dict(read=ref,path=files[0]['path'],noCache=cache,status=status,original=isOriginal,seconds=time.perf_counter()-tick,headers=[x.decode() for x in headers.splitlines() if x.lower().startswith((b'x-cache:',b'cache-control:',b'age:'))])),flush=True)
    return status
added=commit(start,{'additions':files},'Add 64 synthetic files in one API write')
probe('main',False)
deleted=commit(added,{'deletions':[{'path':f['path']} for f in files]},'Delete the 64 synthetic API write probes')
probe('main',False);probe('main',True);probe(deleted,False);probe(added,False)

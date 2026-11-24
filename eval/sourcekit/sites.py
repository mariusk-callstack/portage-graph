import ctypes as C,re,shlex,os,sys,json,time,subprocess,collections
APP=sys.argv[1]; W='/Users/marius.kurgonas/hermes/projects/portage/research/'+({'kickstarter':'discovery-3/apps/kickstarter','icecubes':'discovery-3/apps/icecubes'}.get(APP) or 'reset-eval/'+APP)
G='/Users/marius.kurgonas/hermes/projects/portage/portage-graph'
lines={}
for l in open(W+'/.portage/logs/prepare.log',errors='replace'):
  if '-module-name' in l and 'swiftc' in l and 'SwiftFileList' in l:
    m=re.search(r'-module-name (\S+)',l).group(1)
    if 'arm64' in l or m not in lines: lines[m]=l.strip()
DROP1={'-explicit-module-build','-incremental','-c','-emit-module','-emit-dependencies','-emit-objc-header','-emit-const-values','-enable-batch-mode','-parseable-output','-use-frontend-parseable-output','-save-temps','-no-color-diagnostics','-serialize-diagnostics','-experimental-emit-module-separately-wmo','-validate-clang-modules-once','-whole-module-optimization','-disable-cmo'}
DROP2={'-output-file-map','-emit-module-path','-emit-objc-header-path','-index-store-path','-index-unit-output-path','-clang-scanner-module-cache-path','-sdk-module-cache-path','-clang-build-session-file','-const-gather-protocols-file','-num-threads'}
def args(m):
  a=shlex.split(lines[m]); a=a[a.index('-module-name'):]; out=[];i=0
  while i<len(a):
    x=a[i]
    if x in DROP1 or re.match(r'-j\d+$',x): i+=1
    elif x in DROP2: i+=2
    elif x.startswith('@') and x.endswith('SwiftFileList'): out+=[shlex.split(y)[0] for y in open(x[1:]).read().splitlines()]; i+=1
    else: out.append(x); i+=1
  return out
fileMod={}; A={}
for m in lines:
  try: A[m]=args(m)
  except Exception as e: print('args',m,e); continue
  for x in A[m]:
    if x.endswith('.swift') and x.startswith('/'): fileMod.setdefault(x,m)
L=C.CDLL('/Applications/Xcode.app/Contents/Developer/Toolchains/XcodeDefault.xctoolchain/usr/lib/sourcekitdInProc.framework/sourcekitdInProc')
for f,r,a in(('sourcekitd_request_create_from_yaml',C.c_void_p,[C.c_char_p,C.c_void_p]),('sourcekitd_send_request_sync',C.c_void_p,[C.c_void_p]),('sourcekitd_response_description_copy',C.c_void_p,[C.c_void_p]),('sourcekitd_response_is_error',C.c_bool,[C.c_void_p]),('sourcekitd_response_dispose',None,[C.c_void_p])):
  g=getattr(L,f); g.restype=r; g.argtypes=a
L.sourcekitd_initialize()
libc=C.CDLL(None); libc.free.argtypes=[C.c_void_p]
def types(path):
  y='key.request: source.request.expression.type\nkey.sourcefile: %s\nkey.name: %s\nkey.expectedtypes: []\nkey.compilerargs:\n%s'%(json.dumps(path),json.dumps(path),''.join('  - %s\n'%json.dumps(x) for x in A[fileMod[path]]))
  q=L.sourcekitd_request_create_from_yaml(y.encode(),None)
  r=L.sourcekitd_send_request_sync(q); p=L.sourcekitd_response_description_copy(r); t=C.string_at(p).decode(errors='replace'); libc.free(p)
  return L.sourcekitd_response_is_error(r),t

NAV=re.compile(r"\.(pushViewController|present|show|showDetailViewController|setViewControllers)\(\s*")
NT={"ios.uikit.push","ios.uikit.present","ios.uikit.show-detail","ios.uikit.present-dialog","app.navigates-to","app.presents-dialog","ios.uikit.root","ios.swiftui.navigation-link","ios.swiftui.sheet","ios.swiftui.full-screen-cover","ios.swiftui.popover","ios.swiftui.navigation-destination"}
hit=collections.defaultdict(set); vc=set(); base=collections.defaultdict(set); kind={}
gd=G+'/eval/out/'+APP
for l in open(gd+'/graph.ndjson'):
  d=json.loads(l)
  if 'n' in d:
    n=d['n']; Lb={x['label'] for x in n['labels'] if x['status'] in('agreed','single','resolved')}
    if any(k.startswith('ios.uikit.view-controller') or k.startswith('ios.swiftui.hosting') for k in Lb): vc.add(n['name'])
  elif 'e' in d and d['e']['type'] in('lang.inherits','lang.conforms'): base[d['e']['source'].split('/')[-1].split('.')[-1]].add(d['e']['target'].split('/')[-1].split('.')[-1])
for l in open(gd+'/claims.ndjson'):
  c=json.loads(l)['c']
  if c['fact']['kind']=='edge' and c['polarity']=='affirm' and c['fact']['type'] in NT:
    for e in c['evidence']:
      if e.get('file') and e.get('line'): hit[(e['file'],e['line'])].add((c['fact']['object'].split('/')[-1].split('.')[-1],e['construct']))
def anc(x,seen=None):
  seen=seen if seen is not None else set()
  for b in base.get(x,()):
    if b not in seen: seen.add(b); anc(b,seen)
  return seen
def cls(t):
  if not t: return 'no type'
  u=re.sub(r'^any ','',t.strip()).replace('Optional<','').strip('?!()> ')
  if 'UIAlertController' in t: return 'alert'
  if 'TipUIPopover' in t: return 'sdk concrete'
  if re.fullmatch(r'(\[)?(UIKit\.)?UIViewController(\])?( & .*)?',u) : return 'weak'
  names=re.findall(r'[A-Za-z_]\w*',t)
  if any(n in vc for n in names): return 'project'
  if any(re.fullmatch(r'UI(Navigation|Hosting|TabBar|Split|Page)Controller',n) for n in names): return 'container'
  if any(re.search(r'Controller$',n) for n in names): return 'sdk concrete'
  return 'not a controller'
sites=[];miss=0
for p in sorted(fileMod):
  if not p.startswith(W) or '/.portage/' in p or re.search(r'Test',os.path.relpath(p,W)): continue
  src=open(p,'rb').read(); txt=src.split(b'\n'); want=[]
  off=0
  for i,ln in enumerate(txt,1):
    s=ln.decode(errors='replace')
    if not s.strip().startswith('//') and 'func ' not in s:
      m=NAV.search(s)
      if m:
        o=off+len(s[:m.end()].encode()); rest=src[o:o+300]
        mm=re.match(rb'\s*(?:\w+:\s*)?',rest); want.append((i,m.group(1),o+mm.end()))
    off+=len(ln)+1
  if not want: continue
  e,t=types(p); rel=os.path.relpath(p,W)
  ex=collections.defaultdict(list)
  if not e:
    for a,b,c in re.findall(r'key\.expression_offset: (\d+),\s*key\.expression_length: (\d+),\s*key\.expression_type: "((?:[^"\\]|\\.)*)"',t): ex[int(a)].append((int(b),c))
  for l,k,o in want:
    c=max(ex.get(o,[]))[1] if ex.get(o) else None
    sites.append((rel,l,k,src[o:o+60].decode(errors='replace').split('\n')[0],c,'ERR' if e else cls(c),sorted(hit.get((rel,l),()))))
json.dump(sites,open('sk3-'+APP+'.json','w'))
tot=collections.Counter(x[5] for x in sites); mi=collections.Counter(x[5] for x in sites if not x[6])
print(APP,'sites',len(sites),'all',dict(tot)); print('   no edge',dict(mi))
ok=bad=0;B=[]
for x in sites:
  if x[6] and x[5]=='project':
    names=set(re.findall(r'[A-Za-z_]\w*',x[4])); T={a for a,_ in x[6]}
    if T&names or any(anc(a)&names for a in T) or any(anc(n)&T for n in names): ok+=1
    else: bad+=1; B.append(x)
print('   PROOF sites with an edge and a concrete project type: match',ok,'mismatch',bad)
for x in B[:12]: print('      ',x[0].split('/')[-1],x[1],x[3][:30],'| SK',x[4],'| graph',x[6][:2])
nb=[x for x in sites if x[6] and x[5]=='not a controller']
print('   edge at a site SK says is not a controller:',len(nb)); [print('      ',x[0].split('/')[-1],x[1],x[2],x[3][:30],'|',x[4],'|',x[6][:1]) for x in nb[:8]]

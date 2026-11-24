# Independent measures for one graph directory: judge(app, dir) -> dict of numbers (higher is better unless marked -)
import sys,json,re,collections
D='/private/tmp/claude-501/-Users-marius-kurgonas-hermes-projects-portage/8e5fe3cb-7c0d-490d-b13f-12aa937b1f2e/scratchpad'
G='/Users/marius.kurgonas/hermes/projects/portage/portage-graph'
sys.path.insert(0,G+'/eval'); import score
NT={"ios.uikit.push","ios.uikit.present","ios.uikit.show-detail","ios.uikit.present-dialog","ios.uikit.root"}
def judge(app,dr):
  hit=collections.defaultdict(set); base=collections.defaultdict(set); hosts=collections.defaultdict(set); lab={}; nodes=0
  nm=lambda i:i.split('/')[-1].split('.')[-1].split('@')[0]
  for l in open(dr+'/graph.ndjson'):
    d=json.loads(l)
    if 'n' in d:
      n=d['n']; lab[n['id']]=(n['name'],n.get('file'),{x['label'] for x in n['labels'] if x['status'] in('agreed','single','resolved')})
    elif 'e' in d:
      e=d['e']
      if e['type']=='lang.inherits': base[nm(e['source'])].add(nm(e['target']))
      if e['type']=='ios.swiftui.hosts-root-view': hosts[nm(e['source'])].add(nm(e['target']))
      if e['type'] in NT and e['status'] in('agreed','single','resolved'):
        for x in e['evidence']:
          if x.get('file') and x.get('line'): hit[(x['file'],x['line'])].add(nm(e['target']))
  for l in open(dr+'/claims.ndjson'):
    if '"ios.uikit.' not in l: continue
    c=json.loads(l)['c']; f=c['fact']
    if f['kind']=='edge' and c['polarity']=='affirm' and f['type'] in NT:
      for x in c['evidence']:
        if x.get('file') and x.get('line'): hit[(x['file'],x['line'])].add(nm(f['object']))
  def anc(x,s=None):
    s=set() if s is None else s
    for b in base.get(x,()):
      if b not in s: s.add(b); anc(b,s)
    return s
  r=collections.Counter(); wrong=[]
  try: sites=json.load(open(f'{D}/sk3-{app}.json'))
  except OSError: sites=[]
  for f,l,k,src,t,c,_ in sites:
    g=hit.get((f,l),set())
    if c=='not a controller' and not (t or '').endswith(('View','Sheet','Modal')) and 'some View' not in (t or ''):
      r['nav_phantom']+=bool(g); continue
    if c in('alert','sdk concrete'):
      names=set(re.findall(r'[A-Za-z_]\w*',t or ''))|({'UIAlertController'} if c=='alert' else set())
      r['sdk_missing' if not g else 'sdk_right' if all(x in names or names&anc(x) for x in g) else 'sdk_wrong']+=1; continue
    if c!='project': continue
    T=[n for n in re.findall(r'[A-Za-z_]\w*',t) if n in {v[0] for v in ()} or n not in('UIKit','any','some','Optional')]
    t0=T[-1] if '<' not in t else T[0]
    inner=set(T)
    if t0=='UINavigationController' or 'UINavigationController' in anc(t0): r['sk_container']+=1; continue
    if not g: r['nav_missing']+=1; continue
    good={x for x in g if x in inner or x in hosts.get(t0,()) or t0 in anc(x)}
    if good==g: r['nav_right']+=1
    else: r['nav_wrong']+=1; wrong.append((f.split('/')[-1],l,t,sorted(g)))
  try:
    fm=json.load(open(f'{D}/mods-{app}.json'))
    for i,(n,f,_) in lab.items():
      if i.startswith('t:') and f in fm: r['module_ok' if i[2:].split('/')[0] in fm[f] else 'module_bad']+=1
  except OSError: pass
  s=score.score_app(app,dr+'/graph.ndjson') if app!='x' else None
  for sec in('text','index'):
    if sec in s: r[sec+'_fp']=sum(x['fp'] for x in s[sec].values()); r[sec+'_fn']=sum(x['fn'] for x in s[sec].values())
  for k,x in s['roles'].items():
    a,b=x['rightOfAll'].split('/'); p=x['rightOfLabelled'].split('/'); n=x['noneSilent'].split('/')
    r['role_right']+=int(a); r['role_wrong']+=int(p[1])-int(p[0]); r['role_none_ok']+=int(n[0]); r['role_fn']+=sum(1 for R in x['perRole'].values() for e in R['examples'] if e.startswith('FN')); r['role_extra']+=sum(1 for R in x['perRole'].values() for e in R['examples'] if e.startswith('FP'))
  if app=='wikipedia-ios':
    for j in json.load(open(G+'/eval/edge-judgments-seed47-wikipedia-ios.json'))['screens']:
      has=any(v[0]==nm(j['id']) and 'app.screen' in v[2] for v in lab.values())
      r['scr_true' if j['verdict']=='right' else 'scr_false']+=has
  return dict(r),wrong
if __name__=='__main__':
  for a in sys.argv[2:]:
    r,w=judge(a,f'{sys.argv[1]}/{a}'); print(a,r)
    for x in w[:9]: print('    wrong',*x)

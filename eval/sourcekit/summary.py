import json,os,sys
D='/private/tmp/claude-501/-Users-marius-kurgonas-hermes-projects-portage/8e5fe3cb-7c0d-490d-b13f-12aa937b1f2e/scratchpad/'
O=sys.argv[1] if len(sys.argv)>1 else 'abl-out'
apps=['icecubes','kickstarter','countries','signal-ios','pocket-casts-ios','wikipedia-ios']
good={'nav_right','sdk_right','module_ok','role_right','role_none_ok','scr_true'}; bad={'nav_wrong','sdk_wrong','sdk_missing','module_bad','role_fn','nav_missing','nav_phantom','text_fp','text_fn','role_wrong','role_extra','scr_false'}; weak={'index_fp','index_fn'}
def load(v,a): return json.load(open(f'{D}{O}/{v}/{a}.json'))
for v in open(D+'vars.txt').read().split():
  if v=='none': continue
  helps=[];hurts=[];ch=[]
  for a in apps:
    try: b,x=load('none',a),load(v,a)
    except OSError: print('missing',v,a); continue
    if b['_sig']!=x['_sig']: ch.append(a[:4]+f"({b['_edges']-x['_edges']:+d}e {b['_labels']-x['_labels']:+d}l)")
    for k in good|bad|weak:
      d=b.get(k,0)-x.get(k,0)   # effect of the change being ON
      if not d: continue
      imp=(d>0)==(k in good); t=f"{a[:4]}:{k}{d:+d}"
      (helps if imp else hurts).append(t)
  H={t[:4] for t in helps if not t.split(':')[1].startswith('index')}; U={t[:4] for t in hurts if not t.split(':')[1].startswith('index')}
  verdict='KEEP' if len(H)>=2 and not U else 'one-app' if len(H)==1 and not U else 'MIXED' if H and U else 'HARMS' if U else 'no-measured' if ch else 'NO EFFECT'
  print(f"{verdict:12} {v:14} + {' '.join(sorted(helps))} | - {' '.join(sorted(hurts))} | changes {' '.join(ch)}")

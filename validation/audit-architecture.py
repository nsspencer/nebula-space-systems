"""Static inventory of public module files. Counts literal relative imports only."""
import json,re,collections,pathlib,hashlib
P=pathlib.Path
modules={f.name:f.read_text(encoding='utf-8') for f in P('public').glob('*.mjs')}
edges={name:set(re.findall(r'''(?:from\s*|import\s*(?:\(\s*)?)['"]\./([\w.-]+\.mjs)['"]''',text)) & modules.keys() for name,text in modules.items()}
def reachable(n):
    queue=[n];seen=set()
    while queue:
        v=queue.pop()
        if v not in seen:
            seen.add(v);queue.extend(edges[v])
    return seen
reach={n:reachable(n) for n in modules}
groups={tuple(sorted(v for v in reach[n] if n in reach[v])) for n in modules}
refs=collections.Counter(v for n in modules for v in edges[n])
stats={'publicModules':len(edges),'lines':sum(len(s.splitlines()) for s in modules.values()),'edges':sum(map(len,edges.values())),
'workerModules':sorted(n for n in edges if n.endswith('worker.mjs')),
'workerConstructors':sorted(n for n,v in modules.items() if re.search(r'new\s+Worker\(',v)),
'dbCallers':sorted(n for n,v in modules.items() if 'indexedDB.open(' in v),
'largestByImports':sorted(((len(v),k) for k,v in edges.items()),reverse=True)[:12],
'mostReferenced':refs.most_common(12),'cyclesIncludingDynamic':sorted(g for g in groups if len(g)>1),
'nodeTests':len(list(P('tests').glob('*.test.mjs'))),'browserScripts':len(list(P('tests').glob('*.browser.mjs'))),
'moduleIndex':{k:{'lines':len(modules[k].splitlines()),'sha256':hashlib.sha256(modules[k].encode()).hexdigest(),'references':sorted(edges[k])} for k in sorted(edges)}}
out=P('output/Product-audit/architecture.json')
out.write_text(json.dumps(stats,indent=2),encoding='utf-8')
del stats['moduleIndex']
print(json.dumps(stats))

// Static census of literal module edges among top-level public/*.mjs files.
// Excludes worker URLs, assets, import maps and computed specifiers.
import {readdirSync,readFileSync,mkdirSync,writeFileSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';

const root=fileURLToPath(new URL('../public/',import.meta.url));
export function inventory(folder=root){
  const files=readdirSync(folder).filter(s=>s.endsWith('.mjs')).sort();
  const nodes=new Map(),literal=/\b(?:from\s*|import\s*(\(\s*)?)['"](?:\.\/|\/)([\w.-]+\.mjs)['"]/g;
  const missing=[];
  for(const file of files){
    const data=readFileSync(join(folder,file)),text=data.toString().replace(/^\s*\/\/.*$/gm,'');
    const eager=new Set(),dynamic=new Set();
    for(const [,deferred,name] of text.matchAll(literal)){
      if(files.includes(name))(deferred?dynamic:eager).add(name);
      else if(!existsSync(join(folder,'..',name)))missing.push({file,name});
    }
    nodes.set(file,{eager:[...eager].sort(),dynamic:[...dynamic].sort(),bytes:data.length,
      gzip:gzipSync(data,{level:1}).length,sha256:createHash('sha256').update(data).digest('hex')});
  }
  function reach(file,both){
    const todo=[file],seen=new Set();
    while(todo.length){
      const key=todo.pop();
      if(seen.has(key))continue;
      const v=nodes.get(key);
      if(!v)throw Error('Missing module '+key);
      seen.add(key);todo.push(...v.eager);
      if(both)todo.push(...v.dynamic);
    }
    return seen;
  }
  function groups(both){
    const memberships=new Map(files.map(k=>[k,reach(k,both)]));
    const seen=new Set(),out=[];
    for(const k of files)if(!seen.has(k)){
      const members=[...memberships.get(k)].filter(v=>memberships.get(v).has(k)).sort();
      for(const name of members)seen.add(name);
      if(members.length>1)out.push(members);
    }
    return out.sort((a,b)=>b.length-a.length);
  }
  function weights(entries){
    const names=[...entries].sort();
    return {modules:names.length,bytes:names.reduce((s,n)=>s+nodes.get(n).bytes,0),
      gzip:names.reduce((s,n)=>s+nodes.get(n).gzip,0),names};
  }
  const roots={};
  for(const k of ['app','studio','scenarios','portable-project','analysis-providers','workspace-model','studio-units',
    'scenario-contract','scenario-inspect','inspection-page','inspection-worker','extension-worker','analysis-api','lab-engine','trajectory']){
    const file=k+'.mjs';if(!nodes.has(file))continue;
    const eager=reach(file,false),lazy=[...reach(file,true)].filter(n=>!eager.has(n));
    roots[k]={eager:weights(eager),lazy:weights(lazy)};
  }
  return {modules:files.length,staticEdges:[...nodes.values()].reduce((s,n)=>s+n.eager.length,0),
    dynamicEdges:[...nodes.values()].reduce((s,n)=>s+n.dynamic.length,0),missing,
    cycles:groups(false),cyclesIncludingDynamic:groups(true),roots,files:Object.fromEntries(nodes)};
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){
  const data=inventory(),dir='output/Import-audit';
  mkdirSync(dir,{recursive:true});
  const filename=join(dir,new Date().toISOString().replaceAll(':','-')+'.json');
  writeFileSync(filename,JSON.stringify(data,null,2));
  console.log(filename);
  console.table(Object.entries(data.roots).map(([root,{eager,lazy}])=>({root,eager:eager.modules,eagerBytes:eager.bytes,lazy:lazy.modules,lazyBytes:lazy.bytes})));
  console.log('Unresolved literal imports',data.missing,'Largest static SCC',data.cycles[0]??[],'Largest mixed SCC',data.cyclesIncludingDynamic[0]??[]);
}

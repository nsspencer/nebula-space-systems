// This function is serialized into a disposable classic worker, never
// executed on the Studio origin. Only the signed-off pack and this trusted
// function form the module source. User text always travels as data.
export function pythonWorker(loadPyodide,createPyodideModule){
  const send=self.postMessage.bind(self);
  const encode=new TextEncoder(),decode=new TextDecoder();
  let started=false;
  self.onmessage=async({data})=>{
    if(started)return;
    started=true;
    try{
      if(self.origin!=='null'||'document' in self)throw Error('The Python worker requires an opaque origin.');
      // Blob workers must inherit the frame policy. This request for constant
      // in-memory data has no network destination and must be refused even
      // offline. Fail before starting Pyodide if connect-src isn't enforced.
      const restricted=await fetch('data:text/plain,nebula-csp-probe').then(()=>false,()=>true);
      if(!restricted)throw Error('Python worker network isolation unavailable.');
      // The frame CSP denies all connect requests and module imports. Further
      // remove APIs for spawning children or communicating with other pages.
      const block=name=>Object.defineProperty(self,name,{value:undefined,writable:false,configurable:false});
      for(const name of ['Worker','SharedWorker','BroadcastChannel','WebSocket','WebTransport',
        'EventSource','XMLHttpRequest','RTCPeerConnection','indexedDB','caches','importScripts'])block(name);
      const {files,packages}=data;
      const root='https://runtime.invalid/';
      // Pyodide's loader uses fetch even for embedded bundles. Never delegate
      // to the browser. Only bytes authenticated by the parent are available.
      const asset=async url=>{
        const path=String(url);
        const key=path.startsWith(root)?path.slice(root.length):'';
        if(!key||!Object.hasOwn(files,key))throw Error('Resource outside the approved package set.');
        const type=key.endsWith('.wasm')?'application/wasm':'application/octet-stream';
        return new Response(files[key],{headers:{'Content-Type':type}});
      };
      Object.defineProperty(self,'fetch',{value:asset,configurable:true});
      const lock=JSON.parse(decode.decode(files['pyodide-lock.json']));
      for(const key of Object.keys(lock.packages))if(!packages.includes(key))delete lock.packages[key];
      send('isolated');
      let log='',truncated=false;
      const record=msg=>{
        if(log.length>=16384){truncated=true;return}
        const n=16384-log.length;
        const line=String(msg)+'\n';
        log+=line.slice(0,n);
        if(line.length>n)truncated=true;
      };
      const py=await loadPyodide({indexURL:root,packageBaseUrl:root,
        createPyodideModule,lockFileContents:lock,packages,stdin:()=>null,
        jsglobals:Object.create(null),stdout:record,stderr:record,
        env:{PYTHONHASHSEED:String(data.seed)}});
      block('fetch');
      for(const name of packages)if(!Object.hasOwn(py.loadedPackages,name))
        throw Error('Pinned package failed to initialize: '+name);
      for(const key of Object.keys(files))delete files[key];
      py.runPython(`
import json, math, random
_analyze = None

def column(dataset, key):
    """Read an aligned column. Flagged and missing samples retain their positions."""
    import numpy as np
    fields = dataset['columns']
    index = next((i for i, f in enumerate(fields) if f['id'] == key), None)
    if index is None:
        raise KeyError(key)
    numeric = fields[index].get('type', 'number') in ('number','scalar','time')
    quality = dataset.get('quality') or []
    out = []
    for i,row in enumerate(dataset['rows']):
        value = row[index] if isinstance(row, list) else row.get(key)
        q = (quality[i] or {}) if i < len(quality) else {}
        flag = q[index] if isinstance(q,list) and index < len(q) else q.get(key) if isinstance(q,dict) else None
        if flag in ('excluded', 'missing') or value is None:
            value = np.nan if numeric else None
        out.append(value)
    return np.asarray(out, dtype=float if numeric else object)

def _normal(v):
    if hasattr(v, 'tolist'):
        if getattr(v, 'size', 0) > _limit // 2:
            raise ValueError("Result exceeds output byte budget")
        v = v.tolist()
    if isinstance(v, dict):
        if any(not isinstance(k,str) for k in v):
            raise TypeError("Expected named output fields")
        return {k:_normal(val) for k,val in v.items()}
    if isinstance(v, (tuple, list)):
        return [_normal(val) for val in v]
    if isinstance(v, float) and math.isnan(v):
        return None
    if isinstance(v, int) and abs(v) > 9007199254740991:
        raise ValueError("Integer output exceeds the exact range of a Studio number")
    return v

def _run(packet):
    global _analyze
    data = json.loads(packet)
    if _analyze is None:
        random.seed(data['seed'])
        if 'numpy' in data['packages']:
            import numpy as np
            np.random.seed(data['seed'])
        namespace = {'column':column, '__name__':'analysis'}
        exec(compile(data['source'], '<analysis>', 'exec'), namespace)
        _analyze = namespace.get('analyze')
        if not callable(_analyze):
            raise ValueError('Define analyze(inputs, parameters)')
    result = _analyze(data['inputs'], data['parameters'])
    if not isinstance(result, dict) or not result:
        raise TypeError('Return a dictionary with named outputs')
    return json.dumps(_normal(result), allow_nan=False, separators=(',',':'))

`);
      // A single approved stream keeps the same function namespace, including
      // rolling state and PRNGs. A new run always starts a fresh interpreter.
      const consume=({payload,limit})=>{
        py.globals.set('_request',payload);
        py.globals.set('_limit',limit);
        const result=py.runPython('_run(_request)');
        py.globals.delete('_request');
        if(typeof result!=='string'||result.length>limit)throw Error('Python result exceeds the output byte budget.');
        const bytes=encode.encode('{"outputs":'+result+',"log":'+JSON.stringify(log)+',"warnings":'+
          JSON.stringify(truncated?['Console output truncated to 16384 characters.']:[])+'}');
        log='';truncated=false;
        if(bytes.byteLength>limit)throw Error('Python result exceeds the output byte budget.');
        send(bytes.buffer,[bytes.buffer]);
      };
      self.onmessage=({data})=>{
        try{consume(data)}catch(e){send({error:String(e?.message||e).slice(-4096)})}
      };
      send('computing');
      consume(data);
    }catch(e){send({error:String(e?.message||e).slice(-4096)})}
  };
}

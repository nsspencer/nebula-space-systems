// Read-only editor services shared by the browser and of_custom. Offsets
// use UTF-16 to match textarea.selectionStart. No code or imports are run.
const chars=2*1024*1024,maxTokens=8192,maxNames=2048,maxCells=2048,maxDepth=1024;
const keywords=new Set(('False None True and as assert async await break class continue def del elif else except finally '+
  'for from global if import in is lambda nonlocal not or pass raise return try while with yield').split(' '));
const helpers=('analyze inputs parameters column np math abs all any bool dict enumerate filter float int isinstance len '+
  'list map max min print range reversed round set sorted str sum tuple zip').split(' ');
const keys=('version align mode maxGapMs join derive id name formula refs unit filters column op value groupBy aggregates '+
  'missing select as sort direction true false null').split(' ');
const packages={
  numpy:'abs all allclose any arange arccos arcsin arctan2 array asarray average clip column_stack concatenate corrcoef cos cov cross cumsum degrees diff dot einsum exp fft gradient histogram interp isfinite isnan linalg linspace log log10 max mean median min nan nanmax nanmean nanmedian nanmin nanpercentile nanstd nansum ones percentile pi polyfit prod quantile radians random reshape sin sqrt stack std sum trapezoid var where zeros',
  scipy:'constants integrate interpolate linalg optimize signal sparse special stats',
  pandas:'DataFrame Index Series concat isna merge notna to_datetime to_numeric',
  math:'acos asin atan atan2 ceil cos degrees exp floor fsum hypot isclose isfinite isnan log log10 pi radians sin sqrt tan',
  linalg:'det eig eigh inv lstsq norm solve svd',
  stats:'linregress norm pearsonr spearmanr ttest_ind',
  optimize:'curve_fit least_squares minimize root',
  signal:'correlate filtfilt find_peaks periodogram welch',
  integrate:'quad simpson solve_ivp trapezoid'
};
const aliases={np:'numpy',pd:'pandas',sp:'scipy'};
const packet=['axes','columns','epoch','kind','offset','quality','rows','shape','time'];
const pythonNumber=/(?:0[xX](?:_?[a-fA-F0-9])+|0[oO](?:_?[0-7])+|0[bB](?:_?[01])+|(?:[0-9](?:_?[0-9])*(?:\.(?:[0-9](?:_?[0-9])*)?)?|\.[0-9](?:_?[0-9])*)(?:[eE][+-]?[0-9](?:_?[0-9])*)?[jJ]?)/y;
const jsonNumber=/-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
const identifier=/[_\p{ID_Start}][_\p{ID_Continue}]*/uy;
const lineBreak=c=>c==='\n'||c==='\r';
const quote=c=>c==="'"||c==='"';
const take=(re,s,start)=>{re.lastIndex=start;return re.exec(s)?.[0]};
const list=x=>Array.isArray(x)?x:[];
function lineCount(s){
  let lines=1;
  for(let i=0;i<s.length;i++)if(s[i]==='\n'||s[i]==='\r'&&s[i+1]!=='\n')lines++;
  return lines;
}

// Scan in one pass, including escaped line endings and multiline strings.
// A formatted literal is one lexical token. Embedded expressions are left
// to the language runtime, just like indentation and name resolution.
function scan(s,json,cursor,highlight,warn){
  const tokens=[],cells=[],names=new Set(),imports=new Map(),stack=[];
  let i=0,line=1,begin=0,previous='',imported='',region,excess=0;
  let cell={start:1,title:'Cell 1'},merged=false,clipped=false;
  function mark(start,kind){
    if(!highlight)return;
    if(tokens.length<maxTokens)tokens.push({start,end:i,kind});
    else if(!clipped){warn(line,'Highlighting paused after '+maxTokens+' tokens.');clipped=true}
  }
  function newline(){
    i+=s[i]==='\r'&&s[i+1]==='\n'?2:1;
    line++;begin=i;previous=imported='';
  }
  function marker(title){
    if(merged)return;
    if(line!==cell.start)cells.push({...cell,end:line-1});
    if(cells.length>=maxCells){
      warn(line,'Too many sections for cell navigation. Showing the whole document.');
      cells.length=0;cell={start:1,title:'Document'};merged=true;
    }else cell={start:line,title:title.trim().slice(0,160)||'Cell '+(cells.length+1)};
  }
  function literal(start){
    const ch=s[i],at=line,triple=!json&&s[i+1]===ch&&s[i+2]===ch;
    const n=triple?3:1;
    i+=n;
    const content=i;
    let closed=false;
    while(i<s.length){
      if(s[i]===ch&&(!triple||s[i+1]===ch&&s[i+2]===ch)){
        i+=n;closed=true;break;
      }
      if(lineBreak(s[i])){
        if(!triple)break;
        newline();
      }else if(s[i]==='\\'){
        i++;
        if(i>=s.length)break;
        if(lineBreak(s[i])){
          if(json)break;
          newline();
        }else i++;
      }else i++;
    }
    if(!closed)warn(at,triple?'Unclosed triple-quoted string.':'Unclosed string.');
    if(cursor>=content&&cursor<=i-(closed?n:0))region={kind:'string',start,content,triple};
    mark(start,'string');
    previous='string';
  }
  while(i<s.length){
    const start=i,c=s[i];
    if(lineBreak(c)){newline();continue}
    if(/\s/.test(c)){i++;continue}
    if(!json&&c==='#'){
      while(i<s.length&&!lineBreak(s[i]))i++;
      if(!s.slice(begin,start).trim()){
        const divider=/^#[ \t]*%%(?!%)(.*)$/.exec(s.slice(start,i));
        if(divider)marker(divider[1]);
      }
      if(cursor>start&&cursor<=i)region={kind:'comment'};
      mark(start,'comment');
      continue;
    }
    if(quote(c)){literal(start);continue}
    if(/[0-9]/.test(c)||!json&&c==='.'||json&&c==='-'){
      const number=take(json?jsonNumber:pythonNumber,s,i);
      if(number){i+=number.length;mark(start,'number');previous='number';continue}
    }
    const word=take(identifier,s,i);
    if(word){
      i+=word.length;
      if(!json&&quote(s[i])&&/^(?:r|f|b|u|t|fr|rf|rb|br|rt|tr)$/i.test(word)){literal(start);continue}
      if(json){
        if(['true','false','null'].includes(word))mark(start,'keyword');
      }else if(keywords.has(word))mark(start,'keyword');
      else{
        if(word.length<=160){
          if(names.size<maxNames)names.add(word);
          if(previous==='import'||previous===',')imported=word;
          if(previous==='as'&&imported&&imports.size<maxNames)imports.set(word,imported);
        }
        let next=i;
        while(s[next]===' '||s[next]==='\t')next++;
        if(previous==='def'||previous==='class'||s[next]==='(')mark(start,'function');
      }
      previous=word;
      continue;
    }
    if('([{'.includes(c)){
      if(stack.length<maxDepth)stack.push({c,line});
      else if(!excess++)warn(line,'Bracket nesting exceeds the editor inspection depth.');
    }else if(')]}'.includes(c)){
      if(excess)excess--;
      else{
        const open=stack.pop();
        if(!open)warn(line,'Unexpected closing '+c+'.');
        else if('([{'.indexOf(open.c)!==')]}'.indexOf(c))
          warn(line,'Mismatched '+c+' for '+open.c+' on line '+open.line+'.');
      }
    }
    previous=c;
    i+=s.codePointAt(i)>65535?2:1;
  }
  for(const open of stack)warn(open.line,'Unclosed '+open.c+'.');
  cells.push({...cell,end:line});
  return {tokens,cells,names,imports,region};
}

function suggest(source,{cursor,inputs,outputs,parameters,modules},json,{names,imports,region}){
  const candidates=new Set();
  const add=word=>{
    if(typeof word==='string'&&word.length&&word.length<=160&&candidates.size<maxNames&&
      !/[\r\n\0]/.test(word))candidates.add(word);
  };
  function identifiers(items){
    for(const item of list(items)){
      add(typeof item==='string'?item:item?.id);
      if(candidates.size>=maxNames)break;
    }
  }
  const tail=at=>source.slice(Math.max(0,at-320),at);
  let prefix='';
  if(region?.kind==='comment'||region?.triple)return {prefix,completions:[]};
  if(region?.kind==='string'){
    if(cursor-region.content>160)return {prefix,completions:[]};
    prefix=source.slice(region.content,cursor);
    const before=tail(region.start);
    if(json){
      if(/"op"\s*:\s*$/.test(before))identifiers('gt ge lt le eq ne missing excluded present count sum mean min max stddev rms first last valid'.split(' '));
      else if(/"mode"\s*:\s*$/.test(before))identifiers(['exact','nearest','previous','linear']);
      else if(/"column"\s*:\s*$/.test(before)||/"groupBy"\s*:\s*\[[^\]]*$/.test(before)){
        for(const input of list(inputs))identifiers(input?.columns);
      }else identifiers(keys);
    }else if(/\binputs\s*\[\s*$/.test(before))identifiers(inputs);
    else if(/\bparameters\s*\[\s*$/.test(before))identifiers(parameters);
    else if(/\boutputs\s*\[\s*$|\breturn\s*\{[^{}]*$/.test(before))identifiers(outputs);
    else if(/\binputs\s*\[[^\]]*\]\s*\[\s*$/.test(before))identifiers(packet);
    else if(/\bcolumn\s*\([^,]*,\s*$/.test(before)){
      const selected=/\binputs\s*\[\s*['"]([^'"]+)['"]\s*\]/.exec(before)?.[1];
      for(const input of list(inputs))if(!selected||input?.id===selected)identifiers(input?.columns);
    }else return {prefix:'',completions:[]};
  }else{
    prefix=/[_\p{ID_Continue}]+$/u.exec(tail(cursor))?.[0]??'';
    const before=tail(cursor-prefix.length);
    const owner=/([_\p{ID_Start}][_\p{ID_Continue}]*)\.\s*$/u.exec(before)?.[1]??
      /\bfrom\s+([_\w]+)\s+import\s+[\w, ]*$/.exec(before)?.[1];
    if(json)identifiers(keys);
    else if(owner){
      const object=imports.get(owner)??(Object.hasOwn(aliases,owner)?aliases[owner]:owner);
      if(object==='nebula_package')identifiers(modules);
      else if(Object.hasOwn(packages,object))identifiers(packages[object].split(' '));
      else{
        const source=list(modules).find(m=>m?.id===object)?.source;
        if(typeof source==='string'&&source.length<=262144){
          const symbols=scan(source,false,-1,false,()=>{}).names;
          for(const name of symbols)if(!name.startsWith('_'))add(name);
        }
      }
    }else{
      identifiers(helpers);
      identifiers(inputs);identifiers(parameters);identifiers(outputs);identifiers(modules);
      add('nebula_package');
      for(const name of keywords)add(name);
      for(const name of names)add(name);
    }
  }
  const completions=[];
  for(const word of candidates){
    if(word!==prefix&&word.startsWith(prefix))completions.push(word);
    if(completions.length>=64)break;
  }
  return {prefix,completions};
}

// Patience-style anchors. Pair unanchored edits in order, so pathological
// duplicate lines stay linear rather than constructing an n by m matrix.
function unique(lines,start,end){
  const seen=new Map();
  for(let i=start;i<end;i++)seen.set(lines[i],seen.has(lines[i])?-1:i);
  return seen;
}
function anchors(before,after,start,leftEnd,rightEnd){
  const a=unique(before,start,leftEnd),b=unique(after,start,rightEnd);
  const chain=[];
  for(const [line,left] of a){
    const right=b.get(line);
    if(left<0||!(right>=0))continue;
    let lo=0,hi=chain.length;
    while(lo<hi){
      const mid=(lo+hi)>>>1;
      if(chain[mid].right<right)lo=mid+1;
      else hi=mid;
    }
    chain[lo]={left,right,previous:chain[lo-1]};
  }
  const points=[];
  for(let item=chain.at(-1);item;item=item.previous)points.push(item);
  return points.reverse();
}
function changes(against,source,warn){
  if(against===source)return [];
  if(against.length>chars){
    warn(1,'The previous revision exceeds the editor comparison allowance.');
    return [];
  }
  const split=s=>s.length?s.split(/\r\n?|\n/,50001):[];
  const before=split(against),after=split(source),diff=[];
  if(before.length>50000||after.length>50000){
    warn(1,'Compare smaller sections. The line comparison preview supports 50,000 lines.');
    return diff;
  }
  let left=0,last=before.length,end=after.length;
  while(left<last&&left<end&&before[left]===after[left])left++;
  while(last>left&&end>left&&before[last-1]===after[end-1]){last--;end--}
  let right=left,bytes=0;
  const points=anchors(before,after,left,last,end);
  points.push({left:last,right:end});
  for(const anchor of points){
    while(left<anchor.left||right<anchor.right){
      const line=right+1;
      const a=left<anchor.left?before[left++]:null;
      const b=right<anchor.right?after[right++]:null;
      if(a===b)continue;
      bytes+=2*((a?.length??0)+(b?.length??0));
      if(diff.length>=256||bytes>131072){
        warn(line,'Change preview truncated. Inspect the full source for additional edits.');
        return diff;
      }
      diff.push({line,before:a,after:b});
    }
    left++;right++;
  }
  return diff;
}

export function sourceTools(source,options={}){
  const invalid=message=>Object.assign(Error(message),{code:'INVALID_ARGUMENT'});
  if(typeof source!=='string')throw invalid('Supply source as text.');
  const {engine='python',cursor=source.length,highlight=true,against}=options;
  if(!['python','external','transform'].includes(engine))throw invalid('Select Python or a JSON transform.');
  if(!Number.isSafeInteger(cursor)||cursor<0||cursor>source.length)throw invalid('Select a UTF-16 cursor position within the source.');
  if(typeof highlight!=='boolean'||against!==undefined&&typeof against!=='string')throw invalid('Use a Boolean highlight setting and a text comparison revision.');
  const diagnostics=[];
  const warn=(line,message)=>{
    if(diagnostics.length<64)diagnostics.push({line,message});
    else if(diagnostics.length===64)diagnostics.push({line,message:'Additional diagnostics omitted.'});
  };
  if(source.length>chars){
    warn(1,'Editor analysis paused above '+chars+' UTF-16 characters. Select a smaller section to inspect.');
    return {cells:[{start:1,end:lineCount(source),title:'Document'}],completions:[],prefix:'',tokens:[],diagnostics,
      ...(against!==undefined&&{diff:[]})};
  }
  const json=engine==='transform';
  const scanned=scan(source,json,cursor,highlight,warn);
  if(json&&!diagnostics.length){
    if(source.length>262144)warn(1,'Only brackets and strings are checked for large JSON documents.');
    else try{JSON.parse(source)}catch(e){
      const position=/position (\d+)/i.exec(e.message)?.[1];
      const line=position===undefined?Number(/line (\d+)/i.exec(e.message)?.[1]??1):lineCount(source.slice(0,Number(position)));
      warn(line,'Invalid transform JSON. Check quoted keys, commas and values.');
    }
  }
  const suggestions=suggest(source,{...options,cursor},json,scanned);
  const diff=against===undefined?{}:{diff:changes(against,source,warn)};
  return {cells:scanned.cells,...suggestions,tokens:scanned.tokens,diagnostics,...diff};
}

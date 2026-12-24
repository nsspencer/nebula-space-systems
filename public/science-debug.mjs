// Build only a temporary scientific definition. Its code runs in the same
// operator-approved disposable interpreter as an ordinary browser analysis.
import {definitionOf} from './science-model.mjs';

const valid=x=>Number.isSafeInteger(x)&&x>=1;
const names=['through','breakpoints','watches','offset','count','maxEvents'];
function check(ok,message,path='debug'){
  if(!ok)throw Object.assign(Error(message),{code:'INVALID_DEBUG',path});
}
function settings(raw,length){
  check(raw&&typeof raw==='object'&&!Array.isArray(raw)&&Object.keys(raw).every(key=>names.includes(key)),
    'Choose line breakpoints, watch names, a slice and an event limit.');
  const {through,breakpoints=[],watches=[],offset=0,count=12,maxEvents=80}=raw;
  check(through===undefined||valid(through)&&through<=length,
    'Choose a last line in this source. Line numbers start at 1.','debug.through');
  check(Array.isArray(breakpoints)&&breakpoints.every(valid),'Breakpoints need positive line numbers.','debug.breakpoints');
  check(Array.isArray(watches)&&watches.every(s=>typeof s==='string'&&/^[_\p{ID_Start}][_\p{ID_Continue}]*$/u.test(s)&&
    !s.startsWith('__')&&!['constructor','prototype'].includes(s)),
    'Watch variable names only. Expressions, attributes and calls are unavailable.','debug.watches');
  check(Number.isSafeInteger(offset)&&offset>=0,'Choose a nonnegative slice offset.','debug.offset');
  check(valid(count),'Choose a positive number of array elements.','debug.count');
  check(valid(maxEvents),'Choose a positive event count.','debug.maxEvents');
  return {through,breakpoints:[...new Set(breakpoints)],watches:[...new Set(watches)],offset,count,maxEvents};
}
const columns=[{id:'line',type:'number',unit:'1'},
  ...['event','name','variables','message','file'].map(id=>({id,type:'text',unit:''}))];

export function debugDefinition(d,options={},limits={}){
  check(d?.version===1&&d.engine==='python'&&(d.mode??'batch')==='batch'&&d.vectorBatch==null,
    'Debug an ordinary batch Python definition. Disable streaming and vector grouping in a copy first.','definition');
  check(typeof d.source==='string'&&d.source.trim(),'Supply Python source to inspect.','definition.source');
  const lines=d.source.replace(/\r\n?/g,'\n').split('\n');
  const opts=settings(options,lines.length);
  const {id,name,inputs,parameters,packages,seed,failurePolicy,library}=d;
  const {outputBytes=8*1048576}=limits;
  check(valid(outputBytes),'Use a positive trace byte allowance.','limits.outputBytes');
  const files=library?.modules?.map(m=>'nebula_package/'+m.id+'.py')??[];
  const source=traceProgram(lines.slice(0,opts.through),opts,files,outputBytes);
  return definitionOf({version:1,id,name:name+' · Debug',engine:'python',source,inputs,parameters,packages,seed,
    failurePolicy,outputs:[{id:'trace',name:'Execution trace',kind:'table',columns}],
    ...(library&&{library:{...library,tests:[],templates:[],examples:[]}})});
}

// Quote every included line independently so the entire executed user
// source is readable in consent. Excluded cells never enter the program.
function traceProgram(lines,{through,breakpoints,watches,offset,count,maxEvents},files,outputBytes){
  const quote=JSON.stringify;
  const body=lines.map(line=>'        '+quote(line)).join(',\n');
  return `# Temporary executable debug trace. Snapshots taken before a line can be
# viewed by the connected agent. No original analysis output is retained.
def analyze(inputs, parameters):
    import sys, math, json, itertools
    source = "\\n".join([
${body}
    ])
    through = ${through??'None'}
    breakpoints = set(${quote(breakpoints)})
    watches = set(${quote(watches)})
    module_files = set(${quote(files)})
    offset, count = ${offset}, ${count}
    max_events = ${maxEvents}
    # The broker independently checks exact combined output and log bytes.
    available = ${outputBytes} - 128
    reserve = min(4096, max(128, available // 4))
    rows = []
    stopped = False
    last = None
    scope = {"__name__": "analysis", "column": column}
    if through is not None:
        scope.update(inputs=inputs, parameters=parameters)

    # Do not invoke user formatters, properties, iterators, repr or eval
    # to inspect a watched object. Accept only exact built-in containers
    # and real numeric ndarray instances from the approved NumPy package.
    np = sys.modules.get("numpy")
    ndarray = np.ndarray if np is not None else None
    numeric = () if np is None else (
        np.float16, np.float32, np.float64, np.int8, np.int16, np.int32, np.int64,
        np.uint8, np.uint16, np.uint32, np.uint64, np.bool_, np.complex64, np.complex128)
    def encode(obj):
        return json.dumps(obj, ensure_ascii=True, allow_nan=False, separators=(",", ":"))
    def short(s):
        return s if len(s) <= 256 else s[:255] + "…"
    def scalar(v):
        t = type(v)
        if any(t is k for k in numeric):
            v = v.item()
            t = type(v)
        if v is None or t is bool:
            return v
        if t is int:
            return v if v.bit_length() <= 53 else {"type": "int", "bits": v.bit_length()}
        if t is float:
            return v if math.isfinite(v) else str(v)
        if t is complex:
            return {"type": "complex", "real": scalar(v.real), "imag": scalar(v.imag)}
        if t is str:
            return short(v)
        return {"type": "opaque"}

    def preview(v, room):
        t = type(v)
        if t is ndarray:
            n = v.size
            info = {"type": "ndarray", "shape": list(v.shape), "size": n, "offset": offset}
            if v.dtype.kind not in "buifc":
                info["values"] = []
                info["note"] = "Only numeric array elements are inspected."
                return info
            items = (v.flat[i] for i in range(offset, min(n, offset+count)))
        elif t is list or t is tuple:
            n = len(v)
            info = {"type": t.__name__, "shape": [n], "size": n, "offset": offset}
            items = (v[i] for i in range(offset, min(n, offset+count)))
        elif t is dict:
            n = len(v)
            info = {"type": "dict", "size": n, "offset": offset}
            items = itertools.islice(v, min(offset, n), min(offset+count, n))
        else:
            return scalar(v)
        samples = []
        for item in items:
            value = scalar(item)
            room -= len(encode(value)) + 1
            if room < 0:
                info["truncated"] = True
                break
            samples.append(value)
        info["keys" if t is dict else "values"] = samples
        return info

    def snapshot(locals_, room):
        if type(locals_) is str:
            return locals_
        values = {}
        for key, value in locals_.items():
            if type(key) is not str or key.startswith("__") or key in ("constructor", "prototype"):
                continue
            if watches and key not in watches:
                continue
            if not watches and (key == "column" or type(value) is type(sys) or type(value) is type(snapshot)):
                continue
            if len(key) > room:
                break
            data = preview(value, room)
            room -= len(encode(data)) + len(encode(key)) + 2
            if room < 0:
                break
            values[key] = data
        return encode(values)

    def record(line, event, name, locals_, filename, message="", final=False):
        nonlocal stopped, available, last
        room = min(1048448, available if final else available-reserve)
        if not final and (stopped or len(rows) >= max_events-1 or room < 80):
            stopped = True
            sys.settrace(None)
            return
        row = [max(1, line or 1), event, short(name), "{}", short(message), filename]
        spare = room - len(encode(row)) - 4
        if spare > 0:
            row[3] = snapshot(locals_, spare // 2)
        length = len(encode(row)) + 1
        if length > room and not final:
            stopped = True
            sys.settrace(None)
            return
        if length > room:
            row[3] = "{}"
            row[4] = row[4][:48]
            length = len(encode(row)) + 1
            if length > room:
                raise ValueError("Trace metadata exceeds the output byte allowance")
        rows.append(row)
        available -= length
        if event == "return":
            last = row

    def selected(frame):
        filename = frame.f_code.co_filename
        return (filename == "<analysis>" and frame.f_globals is scope) or filename in module_files

    def trace(frame, event, arg):
        if stopped or not selected(frame):
            return None
        filename = frame.f_code.co_filename
        name = frame.f_code.co_name
        if event == "line":
            mark = filename == "<analysis>" and frame.f_lineno in breakpoints
            record(frame.f_lineno, "breakpoint" if mark else "line", name, frame.f_locals, filename)
        elif event == "return" and name != "<module>":
            record(frame.f_lineno, "return", name, frame.f_locals, filename)
        return trace

    previous = sys.gettrace()
    called = False
    try:
        code = compile(source, "<analysis>", "exec", dont_inherit=True)
        sys.settrace(trace)
        exec(code, scope)
        if through is None and callable(scope.get("analyze")):
            called = True
            scope["analyze"](inputs, parameters)
    except MemoryError:
        raise
    except Exception as exc:
        sys.settrace(None)
        line, name, filename, local = 1, "<module>", "<analysis>", scope
        tb = BaseException.__traceback__.__get__(exc)
        while tb is not None:
            frame = tb.tb_frame
            if selected(frame):
                line, name = tb.tb_lineno, frame.f_code.co_name
                filename, local = frame.f_code.co_filename, frame.f_locals
            tb = tb.tb_next
        kind = type(exc)
        args = BaseException.args.__get__(exc)
        message = kind.__name__ if type(kind) is type else "Exception"
        if args and type(args[0]) is str:
            message += ": " + short(args[0])
        if any(kind is k for k in (SyntaxError, IndentationError, TabError)):
            if exc.filename == "<analysis>" or exc.filename in module_files:
                line, filename = exc.lineno, exc.filename
                name, local = "<module>", {}
                if exc.offset:
                    message += " (column " + str(exc.offset) + ")"
        record(line, "error", name, local, filename, message, True)
    else:
        sys.settrace(None)
        line, name, filename, local = through or len(source.split("\\n")), "<module>", "<analysis>", scope
        if called and last is not None:
            line, _, name, local, _, filename = last
        if stopped:
            record(line, "truncated", name, {}, filename, "Trace limit reached. Increase maxEvents or the output allowance.", True)
        else:
            message = "Cell prefix complete. Automatic analyze call skipped." if through is not None else "Execution complete."
            record(line, "complete", name, local, filename, message, True)
    finally:
        sys.settrace(previous)
    return {"trace": {"rows": rows}}
`;
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceTools} from '../public/science-code.mjs';

function lex(source,options){
  const info=sourceTools(source,options);
  let end=0;
  for(const token of info.tokens){
    assert.ok(token.start>=end&&token.end>token.start&&token.end<=source.length);
    assert.ok(['function','string','keyword','number','comment'].includes(token.kind));
    end=token.end;
  }
  return {...info,of:kind=>info.tokens.filter(t=>t.kind===kind).map(t=>source.slice(t.start,t.end))};
}

test('cell extents are inclusive and comments in Python multiline literals stay part of the literal',()=>{
  const src=[
    'import math',
    '# %% Thermal drift',
    'doc = fr"""ignored )',
    '# %% Fake delimiter',
    'also # not a comment',
    '"""',
    "literal = '''line one",
    '# %% Hidden cell',
    "line three''' # %% inline",
    '  # %% Final result',
    'def analyze(inputs, parameters):',
    '    return {"power": 3.2e-7, "tag":"sensor #"}',
    ''
  ].join('\r\n');
  const r=lex(src);
  assert.deepEqual(r.cells,[{start:1,end:1,title:'Cell 1'},{start:2,end:9,title:'Thermal drift'},
    {start:10,end:13,title:'Final result'}]);
  assert.deepEqual(r.of('comment'),['# %% Thermal drift','# %% inline','# %% Final result']);
  assert.equal(r.of('string').length,5);
  assert.ok(r.of('string')[0].includes('# %% Fake delimiter'));
  assert.deepEqual(r.of('number'),['3.2e-7']);
  assert.deepEqual(r.of('function'),['analyze']);
  assert.deepEqual(r.of('keyword'),['import','def','return']);
  assert.deepEqual(r.diagnostics,[]);
  assert.deepEqual(sourceTools('').cells,[{start:1,end:1,title:'Cell 1'}]);
  assert.deepEqual(sourceTools('# %%\n# %% Next').cells,[{start:1,end:1,title:'Cell 1'},{start:2,end:2,title:'Next'}]);
});

test('tokens retain UTF16 offsets and handle Python escapes, constructors, exponent and nondecimal literals',()=>{
  const src=[
    'tag = "🌙" # orbit',
    'def Δv(a, b):',
    '    return hypot (a,b) + .25 + 0b10_01 + 0xFF + 2_000. + 4e+1j',
    'quoted = "a \\" # \\" ( )"',
    "line = 'text\\",
    "# %% also text'",
    'ok = True'
  ].join('\n');
  const r=lex(src);
  assert.deepEqual(r.of('function'),['Δv','hypot']);
  assert.deepEqual(r.of('number'),['.25','0b10_01','0xFF','2_000.','4e+1j']);
  assert.deepEqual(r.of('comment'),['# orbit']);
  assert.equal(r.tokens.find(t=>t.kind==='comment').start,src.indexOf('# orbit'));
  assert.deepEqual(r.diagnostics,[]);
  assert.equal(r.cells.length,1);
  const noHighlight=lex(src,{highlight:false,engine:'external'});
  assert.deepEqual(noHighlight.tokens,[]);
  assert.deepEqual(noHighlight.cells,r.cells);
  assert.deepEqual(noHighlight.diagnostics,[]);
});

test('diagnostics locate missing, mismatched and stray brackets and unterminated strings with highlighting off',()=>{
  for(const [source,line,message] of [
    ['def analyze():\n    return [1, 2)',2,/Mismatched/],
    ['a = (1\n# )',1,/Unclosed \(/],
    ['a = "ok"\r\n  }',2,/Unexpected/],
    ["x = 1\ns = 'unterminated\n# next",2,/Unclosed string/],
    ['# heading\ns = """open\n# %% Fake',2,/triple-quoted/]
  ]){
    const r=lex(source,{highlight:false});
    assert.equal(r.diagnostics[0].line,line);
    assert.match(r.diagnostics[0].message,message);
    assert.deepEqual(r.tokens,[]);
  }
});

test('completion replaces the cursor prefix and respects bindings, Python aliases and user-defined names',()=>{
  const options={inputs:[{id:'clock',columns:['offset','drift']},{id:'pv',columns:[{id:'speed'}]}],
    outputs:[{id:'curve'}],parameters:[{id:'duration_s'},{id:'enabled'}],
    modules:[{id:'thermal',source:'def flux(angle): return angle**2'}]};
  for(const [text,prefix,word] of [
    ['x = inp','inp','inputs'],['return col','col','column'],['def ana','ana','analyze'],
    ['import numpy as array_lib\narray_lib.me','me','mean'],
    ['import numpy as num\nnu','nu','num'],['from nebula_package import th','th','thermal'],
    ['from nebula_package import thermal as t\nt.fl','fl','flux'],
    ['locally_defined = 42\nloc','loc','locally_defined'],
    ['def flight_time(): pass\nfl','fl','flight_time'],
    ['inputs["cl','cl','clock'],["parameters['du",'du','duration_s'],
    ['column(inputs["clock"], "dr','dr','drift'],
    ["inputs['clock']['qual",'qual','quality'],['return {"cu','cu','curve'],
    ['from math import hy','hy','hypot']
  ]){
    const info=sourceTools(text,options);
    assert.equal(info.prefix,prefix,text);
    assert.ok(info.completions.includes(word),text+' should offer '+word);
    assert.equal(new Set(info.completions).size,info.completions.length);
  }
  const source='message="🌗"\nparameters["du"]';
  const cursor=source.indexOf('du')+2;
  const result=sourceTools(source,{...options,cursor});
  assert.equal(result.prefix,'du');
  assert.deepEqual(result.completions,['duration_s']);
  assert.equal(source.slice(0,cursor-result.prefix.length)+result.completions[0]+source.slice(cursor),
    'message="🌗"\nparameters["duration_s"]');
  assert.deepEqual(sourceTools('column(inputs["clock"], "s',options).completions,[]);
  for(const ignored of ['# code','value = "co','doc="""in','x = 1 # par'])
    assert.deepEqual(sourceTools(ignored,options).completions,[]);
});

test('JSON transform inspection has its own syntax, schema completions and no Python cells',()=>{
  const source='{"version":1, "flags":[true,false,null], "offset":-3.5e2, "name":"# %% ( )"}';
  const options={engine:'transform'};
  const info=lex(source,options);
  assert.deepEqual(info.diagnostics,[]);
  assert.deepEqual(info.of('keyword'),['true','false','null']);
  assert.deepEqual(info.of('number'),['1','-3.5e2']);
  assert.deepEqual(info.of('comment'),[]);
  assert.equal(info.cells.length,1);
  assert.ok(sourceTools('{"ver',options).completions.includes('version'));
  assert.ok(sourceTools('{"align":{"mode":"li',options).completions.includes('linear'));
  assert.ok(sourceTools('{"select":[{"column":"del',{...options,inputs:[{columns:['delay']}]}).completions.includes('delay'));
  for(const invalid of ['{"version":1,}',"{'key': 2}",'{"x":"bad\\x00"}','{"x":NaN}'])
    assert.ok(sourceTools(invalid,options).diagnostics.length>0,invalid);
});

test('line changes anchor insertions and removals without a full dynamic programming matrix',()=>{
  const against='start\r\nx = 1\r\nmiddle\r\nremove\r\nend';
  const next='start\nadded\nx = 2\nmiddle\nend';
  assert.deepEqual(sourceTools(next,{against}).diff,[
    {line:2,before:'x = 1',after:'added'},{line:3,before:null,after:'x = 2'},
    {line:5,before:'remove',after:null}
  ]);
  assert.deepEqual(sourceTools('a\nb\nc',{against:'a\nc'}).diff,[{line:2,before:null,after:'b'}]);
  assert.deepEqual(sourceTools('a',{against:'a\nb'}).diff,[{line:2,before:'b',after:null}]);
  assert.deepEqual(sourceTools('a\r\nb',{against:'a\nb'}).diff,[]);
  assert.equal(sourceTools('a').diff,undefined);
  const left=Array.from({length:7500},(_,i)=>'m'+i+' = '+i);
  const right=left.slice();
  right.splice(3000,0,'extra');right[6501]='different';
  assert.deepEqual(sourceTools(right.join('\n'),{highlight:false,against:left.join('\n')}).diff,[
    {line:3001,before:null,after:'extra'},{line:6502,before:'m6500 = 6500',after:'different'}
  ]);
});

test('bounded previews surface clipping, contain no executable side effects and reject impossible cursor positions',()=>{
  const large=sourceTools('1 '.repeat(9000));
  assert.ok(large.tokens.length<9000);
  assert.match(large.diagnostics[0].message,/Highlighting/);
  const changes=sourceTools('new\n'.repeat(400),{against:'old\n'.repeat(400)});
  assert.ok(changes.diff.length<400);
  assert.match(changes.diagnostics[0].message,/truncated/);
  const over=sourceTools('s'.repeat(2*1024*1024)+'\n');
  assert.deepEqual(over.tokens,[]);
  assert.equal(over.cells[0].end,2);
  assert.match(over.diagnostics[0].message,/paused/);
  const many=sourceTools(']'.repeat(2048));
  assert.ok(many.diagnostics.length<100);
  for(const cursor of [-1,5,.1])assert.throws(()=>sourceTools('abc',{cursor}),{code:'INVALID_ARGUMENT'});
  assert.throws(()=>sourceTools('abc',{engine:'unknown'}),{code:'INVALID_ARGUMENT'});
  const dangerous='throw new Error("must stay text")';
  assert.doesNotThrow(()=>sourceTools(dangerous));
});

// Data-only validation for imported, recovered and locally authored packages.
// Never load a runtime or execute module source to inspect a package.
import {validateModules} from './science-modules.mjs';

const plain=x=>x!=null&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype;
const text=x=>typeof x==='string'&&x.trim().length>0;
const safe=id=>!['__proto__','prototype','constructor'].includes(id);
const identifier=id=>typeof id==='string'&&/^[A-Za-z][A-Za-z0-9_-]*$/.test(id)&&safe(id);
const label=id=>typeof id==='string'&&/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(id)&&safe(id);
const hash=x=>typeof x==='string'&&/^[0-9a-f]{64}$/.test(x);
const versionPart=x=>/^(?:0|[1-9][0-9]*)$/.test(x);
const tag=x=>/^[0-9A-Za-z-]+$/.test(x);
function semver(version){
  if(!text(version))return false;
  const [release,build,...extra]=version.split('+');
  if(extra.length||build!==undefined&&!build.split('.').every(tag))return false;
  const hyphen=release.indexOf('-');
  if(hyphen>=0&&!release.slice(hyphen+1).split('.').every(x=>tag(x)&&!/^0[0-9]+$/.test(x)))return false;
  const numbers=(hyphen<0?release:release.slice(0,hyphen)).split('.');
  return numbers.length===3&&numbers.every(versionPart);
}
function ensure(valid,message,path){
  if(!valid)throw Object.assign(Error(message),{code:'INVALID_PACKAGE',...(path&&{path})});
}
function fields(item,name,required,optional=[]){
  ensure(plain(item),'Expected a '+name+' object.');
  for(const key of required)ensure(Object.hasOwn(item,key),'Missing '+name+' field '+key+'.');
  for(const key of Object.keys(item))
    ensure(required.includes(key)||optional.includes(key),'Unknown '+name+' field '+key+'.');
}
function named(items,name,keys,validate){
  const seen=new Set();
  for(const item of items){
    fields(item,name,['id','name',...keys]);
    ensure(identifier(item.id)&&!seen.has(item.id),'Choose a distinct '+name+' ID starting with a letter.');
    ensure(text(item.name),'Enter a name for '+name+' '+item.id+'.');
    seen.add(item.id);
    validate(item);
  }
}
function validateLock(lock){
  fields(lock,'environment lock',['id','digest'],['packages','python']);
  ensure(label(lock.id)&&hash(lock.digest),'Supply a runtime ID and a lowercase SHA-256 environment digest.');
  if(Object.hasOwn(lock,'python'))ensure(typeof lock.python==='string'&&/^[0-9]+(?:\.[0-9]+){2}$/.test(lock.python),
    'Use a complete Python release version in the environment lock.');
  if(Object.hasOwn(lock,'packages')){
    ensure(plain(lock.packages),'Supply locked package versions by dependency name.');
    for(const [id,version] of Object.entries(lock.packages)){
      ensure(label(id)&&typeof version==='string'&&/^[0-9][A-Za-z0-9]*(?:[._+!-][A-Za-z0-9]+)*$/.test(version),
        'Use an exact dependency version in the environment lock for '+id+'.');
    }
  }
}
function checked(name,fn){
  try{fn()}catch(e){ensure(false,name+' · '+e.message,e.path)}
}

export function validateLibrary(d,{valuesFor,validateChecks}={}){
  const lib=d.library;
  if(lib===undefined)return;
  ensure(['python','transform'].includes(d.engine),'A reusable package needs a browser Python or transform definition.');
  const lists=['modules','examples','tests','references','templates'];
  fields(lib,'library',['id','version','documentation','lock',...lists]);
  ensure(identifier(lib.id),'Choose a package ID starting with a letter, using letters, digits, underscores or hyphens.');
  ensure(semver(lib.version),'Use a semantic package version such as 1.0.0.');
  ensure(text(lib.documentation),'Document the package and its intended use.');
  for(const name of lists)ensure(Array.isArray(lib[name]),'Supply '+name+' as an array, even when empty.');
  validateLock(lib.lock);
  for(const module of lib.modules)fields(module,'module',['id','source']);
  checked('Package modules',()=>validateModules(d));
  function parameters(item){
    ensure(plain(item.parameters),'Supply parameter overrides for '+item.id+' as an object.');
    checked(item.id,()=>valuesFor(d,item.parameters));
  }
  named(lib.examples,'example',['parameters'],parameters);
  named(lib.tests,'test',['parameters','checks'],item=>{
    parameters(item);
    ensure(Array.isArray(item.checks)&&item.checks.length,'Add at least one check to package test '+item.id+'.');
    checked(item.id,()=>validateChecks(d,item.checks));
  });
  for(const reference of lib.references){
    fields(reference,'reference',['title','citation'],['sha256']);
    ensure(text(reference.title)&&text(reference.citation),'Enter a title and citation for each reference.');
    ensure(!Object.hasOwn(reference,'sha256')||hash(reference.sha256),'Use a lowercase SHA-256 digest for a reference.');
  }
  named(lib.templates,'template',['output','settings'],item=>{
    ensure(d.outputs.some(o=>o.id===item.output),'Choose an existing output for template '+item.id+'.');
    ensure(plain(item.settings),'Supply display settings as an object for '+item.id+'.');
  });
}

// A test binds a complete parameter set. An omitted entry means the declared
// default, so an unrelated sweep must never acquire a default-only test.
export function matchingTests(d,parameters={}){
  if(!d.library?.tests?.length)return [];
  const declared=d.parameters??[];
  const known=new Set(declared.map(p=>p.id));
  if(!plain(parameters)||Object.keys(parameters).some(id=>!known.has(id)))return [];
  const resolve=(map,p)=>Object.hasOwn(map,p.id)?map[p.id]:p.value;
  return d.library.tests.filter(test=>declared.every(p=>resolve(parameters,p)===resolve(test.parameters,p)));
}

export function effectiveChecks(d,parameters){
  const result=(d.checks??[]).map(check=>({...check}));
  for(const test of matchingTests(d,parameters))
    for(const check of test.checks)result.push({...check,testId:test.id});
  return result;
}

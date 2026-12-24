// Data-only validation and deterministic source construction. User Python
// reaches the interpreter solely through the normal reviewed sandbox path.
// Bump this format if changing the generated program's import semantics.
export const moduleFormat='nebula-python-modules-v1';
const reserved=new Set(('False None True and as assert async await break class continue def del elif else except '+
  'finally for from global if import in is lambda nonlocal not or pass raise return try while with yield '+
  'constructor prototype').split(' '));
function check(ok,message,path){
  if(!ok)throw Object.assign(Error(message),{code:'INVALID_MODULE',path});
}
export function validateModules(d){
  const modules=d.library?.modules===undefined?[]:d.library.modules;
  check(Array.isArray(modules),'Declare an ordered list of Python modules.','library.modules');
  check(!modules.length||d.engine==='python','Library modules require browser Python.','library.modules');
  const seen=new Set();
  for(const [i,module] of modules.entries()){
    const path='library.modules['+i+']';
    const id=module?.id,source=module?.source;
    check(typeof id==='string'&&/^[A-Za-z][A-Za-z0-9_]*$/.test(id)&&!reserved.has(id),
      'Choose a Python module name beginning with a letter. Avoid keywords, periods and paths.',path+'.id');
    check(!seen.has(id),'Duplicate Python module '+id+'.',path+'.id');
    seen.add(id);
    check(typeof source==='string'&&source.trim()&&!/[\0\ud800-\udfff]/u.test(source),
      'Provide nonempty Unicode source without NUL bytes for '+id+'.',path+'.source');
  }
  return modules;
}

// A JSON-quoted string of Unicode scalars is also a Python string literal.
// This keeps module text separate from trusted loader syntax and preserves
// indentation, quotes, backslashes, newlines and future imports verbatim.
export function pythonSource(d){
  const modules=validateModules(d);
  if(!modules.length)return d.source;
  const {id,version}=d.library;
  const sources=Object.fromEntries(modules.map(m=>['nebula_package.'+m.id,m.source]));
  const quote=JSON.stringify;
  return `# ${moduleFormat}
def _install_nebula_package():
    import importlib.util
    import sys
    root = "nebula_package"
    sources = ${quote(sources)}
    if root in sys.modules:
        raise ImportError("Reserved package name already loaded: " + root)

    class _LocalModules:
        def find_spec(self, fullname, path=None, target=None):
            if fullname == root or fullname in sources:
                return importlib.util.spec_from_loader(fullname, self, is_package=fullname == root)
            return None

        def create_module(self, spec):
            return None

        def get_source(self, fullname):
            return sources.get(fullname)

        def exec_module(self, module):
            name = module.__name__
            if name == root:
                module.__version__ = ${quote(version)}
                module.__package_id__ = ${quote(id)}
                module.__all__ = tuple(s.rsplit(".", 1)[1] for s in sources)
                return
            module.__file__ = name.replace(".", "/") + ".py"
            module.column = column
            exec(compile(sources[name], module.__file__, "exec", dont_inherit=True), vars(module))

    sys.meta_path.insert(0, _LocalModules())

_install_nebula_package()
del _install_nebula_package
exec(compile(${quote(d.source)}, "<analysis>", "exec", dont_inherit=True), globals())
`;
}

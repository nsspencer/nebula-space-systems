import test from 'node:test';
import assert from 'node:assert/strict';
import {codexConfig,suggestedCode} from '../public/codex-vscode.mjs';

test('VS Code can run the downloaded bridge directly without shell commands or a CLI',()=>{
  const bridge='"D:\\Users\\a user\\My documents\\nebula-mcp.mjs"';
  const executable=suggestedCode(bridge,'Win32');
  assert.equal(executable,'D:/Users/a user/AppData/Local/Programs/Microsoft VS Code/Code.exe');
  const snippet=codexConfig({bridge,executable});
  assert.match(snippet,/^\[mcp_servers\.nebula\]\ncommand = "D:\/Users\/a user\//);
  assert.match(snippet,/args = \["D:\/Users\/a user\/My documents\/nebula-mcp.mjs", "--port", "0"\]/);
  assert.match(snippet,/ELECTRON_RUN_AS_NODE = "1"/);
  assert.doesNotMatch(snippet,/token|--origin|powershell|cmd\.exe/i);
});

test('other platforms, editor location overrides, local Studio and Node fallback',()=>{
  const bridge='/Users/test/Nebula/data.mjs';
  assert.match(suggestedCode(bridge,'MacIntel'),/Contents\/MacOS\/Electron$/);
  const linux=suggestedCode('/home/user/nebula-mcp.mjs','Linux');
  assert.match(codexConfig({bridge,executable:linux}),/command = "\/usr\/share\/code\/code"/);
  const origin='http://127.0.0.1:4180';
  const result=codexConfig({bridge,executable:'node',origin});
  assert.doesNotMatch(result,/ELECTRON/);
  assert.ok(result.includes('"--origin", "'+origin+'"'));
  const portable=codexConfig({bridge,executable:linux,origin,offline:true});
  assert.ok(portable.includes('"--port", "4174", "--origin", "'+origin+'"'));
  assert.ok(codexConfig({bridge:'/home/a"b/main.mjs',executable:'/custom/Code - Insiders.exe'}).includes('a\\"b'));
});

test('reject ambiguous paths, arbitrary commands, TOML injection and unexpected origins',()=>{
  const bridge='/tmp/nebula.mjs',executable='/usr/share/code/code';
  for(const bad of ['relative.mjs','~/x.mjs','https://example.com/x.mjs','/tmp/foo.mjs\n[bad]\n/x.mjs','/tmp/a.mjs.txt'])
    assert.throws(()=>codexConfig({bridge:bad,executable}));
  for(const bad of ['code.cmd','/bin/sh','/tmp/code\nargs=[]','//host/path/Code.exe'])
    assert.throws(()=>codexConfig({bridge,executable:bad}));
  for(const origin of ['http://127.0.0.1.evil.example','https://example.org','http://127.0.0.1:1234/?x'])
    assert.throws(()=>codexConfig({bridge,executable,origin}));
});

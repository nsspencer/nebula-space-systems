// The Codex extension reads this TOML directly. Treat file paths as
// arguments, never terminal commands, and never put them into mission state.
function path(value) {
  const name=String(value??'').trim().replace(/^"([^"]+)"$/,'$1');
  if(/[\x00-\x1f\x7f]/.test(name))throw Error('Use one path per field.');
  return /^[a-z]:\\/i.test(name)?name.replaceAll('\\','/'):name;
}

const absolute=/^(?:[a-z]:\/|\/(?!\/))/i;
export function suggestedCode(bridge,platform=''){
  const name=path(bridge);
  const user=name.match(/^([a-z]:\/Users\/[^/]+)\//i);
  if(user)return user[1]+'/AppData/Local/Programs/Microsoft VS Code/Code.exe';
  if(/^[a-z]:\//i.test(name)||/^Win/i.test(platform))return 'C:/Program Files/Microsoft VS Code/Code.exe';
  if(/^\/Users\//.test(name)||/^Mac/i.test(platform))return '/Applications/Visual Studio Code.app/Contents/MacOS/Electron';
  return '/usr/share/code/code';
}

export function codexConfig({bridge,executable,origin,offline=false}){
  const script=path(bridge), command=path(executable);
  if(!absolute.test(script)||!/^.+\/[^/]+\.mjs$/i.test(script))
    throw Error('Enter the full path to your saved .mjs bridge file.');
  const node=command==='node'||/\/node(?:\.exe)?$/i.test(command);
  if(command!=='node'&&(!absolute.test(command)||!/(?:\/(?:code(?: - insiders|-insiders)?|electron|node)(?:\.exe)?)$/i.test(command)))
    throw Error('Use the full path to the VS Code application executable or enter node.');
  // Portable Studio explicitly authorizes only this loopback bridge port.
  const args=[script,'--port',offline?'4174':'0'];
  if(origin){
    const u=new URL(origin);
    if(u.origin!==origin||u.protocol!=='http:'||u.hostname!=='127.0.0.1')
      throw Error('Use the exact local Studio address.');
    args.push('--origin',origin);
  }
  return [
    '[mcp_servers.nebula]',
    'command = '+JSON.stringify(command),
    'args = ['+args.map(arg=>JSON.stringify(arg)).join(', ')+']',
    ...node?[]:['env = { ELECTRON_RUN_AS_NODE = "1" }'],
    'startup_timeout_sec = 20',
    'tool_timeout_sec = 300',
  ].join('\n');
}

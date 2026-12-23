// A self-contained, inspectable Node stdio bridge. Only public tool schemas
// are embedded. The private workspace and analysis implementation stay in Studio.
import {readFile} from 'node:fs/promises';
import {automationTools} from '../public/automation-tools.mjs';

export async function webBridge(){
  const template=(await readFile(new URL('../bridge.mjs',import.meta.url),'utf8')).replaceAll('\r\n','\n');
  const schemas=automationTools().map(({name,description,inputSchema})=>({name,description,inputSchema}));
  const source=template
    .replace("import {automationTools} from './public/automation-tools.mjs';",()=> 'const automationTools=()=>'+JSON.stringify(schemas)+';')
    .replace("const defaultOrigin='http://127.0.0.1:4173';",'const defaultOrigin=webOrigin;');
  if(!source.includes('const defaultOrigin=webOrigin;')||!source.includes('const automationTools=()=>[')||
    /^import .* from (?!'node:)/m.test(source))throw Error('Unexpected standalone MCP bridge imports or default origin');
  return source;
}

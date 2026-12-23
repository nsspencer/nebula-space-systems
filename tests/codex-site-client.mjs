// Temporary test adapter for the standalone Codex MCP client. No production
// route, separate registry or app internals. Every call goes through Chromium's
// native document.modelContext tools on the actual tab.
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {randomBytes} from 'node:crypto';
import {exerciseRelay} from './codex-relay.mjs';

export async function codexSite(registry,invoke,verify){
  const sdk=createRequire(new URL('../.orbital-cache/mcp-check/verify.cjs',import.meta.url));
  const {Server}=sdk('@modelcontextprotocol/sdk/server/index.js');
  const {StreamableHTTPServerTransport}=sdk('@modelcontextprotocol/sdk/server/streamableHttp.js');
  const {ListToolsRequestSchema,CallToolRequestSchema}=sdk('@modelcontextprotocol/sdk/types.js');
  const token=randomBytes(32).toString('hex');
  const tools=registry.map(({name,description,inputSchema,outputSchema,annotations})=>({
    name,description,inputSchema:typeof inputSchema==='string'?JSON.parse(inputSchema):inputSchema,
    ...(outputSchema&&{outputSchema:typeof outputSchema==='string'?JSON.parse(outputSchema):outputSchema}),
    annotations:{readOnlyHint:annotations?.readOnlyHint===true}
  }));
  const server=createServer(async(req,res)=>{
    if(req.url!=='/mcp'||req.headers.host!=='127.0.0.1:'+server.address().port||req.headers.origin||
        req.headers.authorization!=='Bearer '+token){res.writeHead(403);res.end();return}
    if(req.method!=='POST'){res.writeHead(405);res.end();return}
    const client=new Server({name:'native-site-check',version:'1'},{capabilities:{tools:{}}});
    const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
    client.setRequestHandler(ListToolsRequestSchema,()=>({tools}));
    client.setRequestHandler(CallToolRequestSchema,async({params})=>{
      const result=await invoke(params.name,params.arguments);
      return {content:[{type:'text',text:JSON.stringify(result)}],structuredContent:result};
    });
    res.on('close',()=>client.close().catch(()=>{}));
    try{
      await client.connect(transport);
      await transport.handleRequest(req,res);
    }catch(e){console.error(e.message);if(!res.headersSent)res.writeHead(500);res.end()}
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');
  try{await exerciseRelay('http://127.0.0.1:'+server.address().port+'/mcp',token,verify)}
  finally{server.close();server.closeAllConnections()}
}

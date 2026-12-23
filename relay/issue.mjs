import {writeFile} from 'node:fs/promises';
import {configuration,secret,digest} from './config.mjs';

const [origin,studio,minutes='60']=process.argv.slice(2);
if(!origin||!studio)throw Error('Provide relay origin, Studio origin and optionally lifetime in minutes.');
const id=secret().slice(0,20),tab=secret(),agent=secret();
const maxMinutes=Number(minutes),expiresAt=new Date(Date.now()+maxMinutes*60000).toISOString();
const config={origin,rooms:{[id]:{studio,tabHash:await digest(tab),agentHash:await digest(agent),expiresAt,maxMinutes}}};
configuration(config);
const opts={mode:0o600,flag:'wx'};
const prefix='relay/'+id;
await writeFile(prefix+'.room.local.json',JSON.stringify(config,null,2)+'\n',opts);
await writeFile(prefix+'.credentials.local.json',JSON.stringify({url:origin+'/mcp/'+id,expiresAt,tab,agent},null,2)+'\n',opts);
console.log('Wrote '+prefix+'.room.local.json and '+prefix+'.credentials.local.json. Protect the latter and share each role separately.');

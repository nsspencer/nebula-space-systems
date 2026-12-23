import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {createServer} from 'node:http';
import {once} from 'node:events';

import {publish} from '../publish.mjs';


const hour=3600000;
const start=Date.UTC(2026,11,22,12);
const iso=t=>new Date(t).toISOString();
const csv='OBJECT_NAME,NORAD_CAT_ID,EPOCH,MEAN_MOTION,ECCENTRICITY,INCLINATION,RA_OF_ASC_NODE,ARG_OF_PERICENTER,MEAN_ANOMALY\n';
const omm=(name,time)=>csv+name+','+iso(time)+',15.1,0.001,28,40,0,0\n';
const directory=JSON.parse(readFileSync('public/orbit-assets/spaceports/sites.geojson'));
const sites='#Site\tLongitude\tLatitude\n# Updated 2026 Dec 22\n'+directory.features.flatMap(f=>
  f.properties.codes.map(c=>[c,...f.geometry.coordinates].join('\t'))).join('\n');
const code=directory.features.find(f=>f.properties.codes.length).properties.codes[0];
const satcat='NORAD_CAT_ID,OWNER,OBJECT_TYPE\n'+Array.from({length:10000},(_,i)=>(20000+i)+',US,PAY').join('\n');
const rows=Array.from({length:400},(_,i)=>iso(start+(i-399)*24*hour).slice(0,10)+',1,2,3,OBS').join('\n');
const archive='/api/v1/catalog/snapshots/12345678-0000-0000-0000-123456789abc/spacetrack.csv.gz';

export function fixture(){
  const files=new Map(),requests=[],operations=[];
  let index=0;
  const previous={publishedAt:iso(start-24*hour),fetchedAt:iso(start-24*hour),version:'old',
    elements:[['25544','ISS',start,15,.001,52,0,0,0,0,0,0]]};
  const baseline={active:previous,full:previous,labels:{objects:{},owners:{}},sites:structuredClone(directory)};
  for(const f of baseline.sites.features)f.properties.attempts=0;
  const f={time:start,files,requests,operations,baseline,epoch:start,version:'v1',cors:'*',
    advance:h=>{f.time+=h*hour;},head:()=>JSON.parse(files.get('/public-data/feeds/revision.json').body),
    ledger:()=>JSON.parse(files.get('/private-data/publisher/state.json').body)};
  const store=prefix=>({
    async get(path){
      const key=prefix+path;
      operations.push(['GET',key]);
      if(f.fail?.('GET',key))throw Error('503');
      return files.get(key)??null;
    },
    async put(path,bytes,{match}={}){
      const key=prefix+path;
      operations.push(['PUT',key]);
      if(f.fail?.('PUT',key))throw Error('503');
      const prior=files.get(key);
      if(match!==undefined&&(prior?.etag??null)!==match)throw Error('412');
      const etag=String(++index);
      files.set(key,{etag,body:bytes,headers:{'cache-control':key.endsWith('.json')?'no-store':'immutable'}});
      return etag;
    }
  });
  async function load(url,options){
    requests.push(url);
    const override=await f.respond?.(url,options);
    if(override)return override;
    if(url.endsWith('jsonDir.php'))return Response.json([{FILE_NAME:'gp-data.csv',FILE_MTIME:iso(f.epoch).slice(0,19).replace('T',' ')+' UTC'}]);
    if(url.includes('gp.php'))return new Response(omm('ISS,25544',f.epoch));
    const body=omm('HST,20580',f.epoch);
    if(url.endsWith('/login'))return new Response(body);
    const bytes=gzipSync(body);
    if(url.endsWith('manifest.json'))return Response.json({version:f.version,generatedAt:iso(f.epoch),
      files:[{name:'spacetrack.csv.gz',url:archive,sha256:createHash('sha256').update(bytes).digest('hex')}]});
    if(url.endsWith(archive))return new Response(bytes);
    if(url.includes('Last5Years')){
      if(options.headers['If-None-Match']==='"daily"')return new Response(null,{status:304});
      const columns=url.includes('/SW-')?'F10.7_OBS,F10.7_OBS_CENTER81,AP_AVG,F10.7_DATA_TYPE':'UT1-UTC,X,Y,DATA_TYPE';
      return new Response('DATE,'+columns+'\n'+rows,{headers:{ETag:'"daily"'}});
    }
    if(url.endsWith('/satcat.csv'))return new Response(satcat);
    if(url.endsWith('sources.php'))return new Response('<tr><td>US</td><td>USA</td></tr><tr><td>PRC</td><td>China</td></tr>');
    if(url.endsWith('sites.tsv'))return new Response(sites);
    if(url.endsWith('launch.tsv'))return new Response('#Launch_Tag\tLaunchCode\tLaunch_Site\tLaunch_Date\tAscent_Site\n# Updated 2026 Dec 22\n1\tOS\t'+code+'\t2026\t-');
    if(url.endsWith('.tsv'))return new Response('#JCAT\tCategory\nS25544\tSCI');
    throw Error('Unexpected provider '+url);
  }
  f.stores=()=>({publicStore:store('/public-data/'),privateStore:store('/private-data/'),
    prune:async keep=>{for(const k of files.keys())if(k.endsWith('.gz')&&!keep.some(p=>k.endsWith('/'+p)))files.delete(k);}});
  f.run=options=>publish({...f.stores(),baseline,load,now:()=>f.time,...options});
  f.serve=async(staticFiles)=>{
    f.publicReads=[];
    const server=createServer((req,res)=>{
      f.publicReads.push(req.url);
      const record=staticFiles?staticFiles.get(req.url):files.get('/public-data'+req.url);
      if(!record||f.down){res.writeHead(503);res.end();return;}
      res.writeHead(200,{...record.headers,'Access-Control-Allow-Origin':f.cors});
      res.end(f.corrupt&&req.url.endsWith('.gz')?'broken':record.body);
    });
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    return {url:'http://127.0.0.1:'+server.address().port,close:()=>new Promise(resolve=>server.close(resolve))};
  };
  return f;
}

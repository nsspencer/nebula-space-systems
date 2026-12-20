import {Worker} from 'node:worker_threads';
import {randomBytes} from 'node:crypto';

// The LAN listener stays read-only. Local studies are retained only in memory,
// addressed by a random capability in a request header, never by a URL.
export function localStudies(json){
  const jobs=new Map();
  let receiving=false;
  function drop(id){
    const j=jobs.get(id);if(!j)return;
    jobs.delete(id);clearTimeout(j.expiry);j.worker?.terminate();
  }
  async function handle(req,res){
    const host=req.headers.host;
    if(!/^((localhost|127\.0\.0\.1)(:\d+)?)$/.test(host)||!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)||
       req.headers.origin!=='http://'+host||req.headers['content-type']!=='application/json'||req.method!=='POST')
      return json(res,{error:'Background studies require the local Studio origin.'},403);
    const key=req.headers['x-study-key'];
    if(key){
      const job=jobs.get(key);
      if(!job)return json(res,{error:'Study expired or the server restarted. Rerun the saved recipe.'},404);
      if(req.headers['x-study-action']==='cancel'){drop(key);return json(res,{cancelled:true});}
      return json(res,job.status);
    }
    if(receiving||[...jobs.values()].filter(j=>j.worker).length>=2)return json(res,{error:'Two studies can run at once on this host. Please try again shortly.'},429);
    receiving=true;
    try{
      const chunks=[];let size=0;
      for await(const chunk of req){
        size+=chunk.length;
        if(size>16*1024**2)return json(res,{error:'Use browser workers for projects above 16 MiB.'},413);
        chunks.push(chunk);
      }
      let data;
      try{data=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{return json(res,{error:'Invalid study JSON.'},400);}
      if(!data?.project||!data.recipe)return json(res,{error:'Supply a project and a study.'},400);
      if(jobs.size>=8)drop([...jobs].find(([,j])=>!j.worker)[0]);
      const id=randomBytes(24).toString('hex');
      const worker=new Worker(new URL('./studio-job-worker.mjs',import.meta.url),{
        workerData:{project:data.project,recipe:data.recipe},resourceLimits:{maxOldGenerationSizeMb:384}});
      const job={worker,status:{progress:0}};jobs.set(id,job);
      const finish=status=>{
        if(!jobs.has(id)||!job.worker)return;
        job.status=status;job.worker=null;clearTimeout(job.expiry);
        job.expiry=setTimeout(()=>drop(id),6*3600000);job.expiry.unref();
        void worker.terminate();
      };
      job.expiry=setTimeout(()=>finish({error:'The host time limit of 60 minutes was reached.'}),3600000);
      worker.on('message',m=>{if(m.error||m.result)finish(m);else if(job.worker)job.status=m;});
      worker.on('error',e=>finish({error:e.message}));
      worker.on('exit',()=>finish({error:'Background study stopped unexpectedly.'}));
      return json(res,{key:id},202);
    }finally{receiving=false;}
  }
  return {handle,close(){for(const key of jobs.keys())drop(key);}};
}

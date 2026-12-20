import {compareGmat} from './gmat-reference.mjs';

self.onmessage=async({data})=>{
  try{
    const [text,eop]=await Promise.all(['stanford-reference','eop'].map(async key=>{
      const res=await fetch(new URL('gmat-'+key+'.json',import.meta.url),{cache:'no-cache'});
      if(!res.ok)throw Error('Cannot read reference '+key+' ('+res.status+').');
      return key==='eop'?res.json():res.text();
    }));
    self.postMessage({result:compareGmat(text,eop,data.policy,data.limits,data.frameLimits)});
  }catch(error){self.postMessage({error:error.message});}
};

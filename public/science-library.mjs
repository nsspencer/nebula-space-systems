// Local reusable definitions only. Dataset pages, approvals and agent sessions
// never move into the library. Each revision is addressed by its full hash.
import {definitionOf} from './science-model.mjs';
import {scienceDigest} from './science-data.mjs';
const key='nebula.science.library.v1';
export function templates(storage=localStorage){
  const entries=JSON.parse(storage.getItem(key)??'[]');
  return entries.map(({definition,digest,created})=>{
    const clean=definitionOf(definition);
    if(scienceDigest(clean)!==digest)throw Error('Library entry changed. Review the original source before using it.');
    return {definition:clean,digest,created};
  });
}
export function saveTemplate(d,storage=localStorage){
  const list=templates(storage),definition=definitionOf(d),digest=scienceDigest(definition);
  if(!list.some(v=>v.digest===digest)){
    list.unshift({definition,digest,created:Date.now()});
    storage.setItem(key,JSON.stringify(list));
  }
  return digest;
}
export function forgetTemplate(digest,storage=localStorage){
  storage.setItem(key,JSON.stringify(templates(storage).filter(x=>x.digest!==digest)));
}

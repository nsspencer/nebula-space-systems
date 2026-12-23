// Replaced by the file-only build. No hostname or network probes.
export const staticSite = false;
// Set only in a verified intranet build. A URL parameter cannot switch modes.
export const DISCONNECTED = false;
export const offlineCloud = null;
export const feedOrigin = '';
// Local installations keep the full asset set. The Pages build selects
// individually cleared assets before assembling its upload directory.
export const releaseAssets = {grab:true,meteosat:true,referenceClouds:true};

// Keep the transport private. Only the origin baked into the reviewed
// release can supply feeds. Options, projects and responses cannot replace it.
const feeds={
  slot:key=>feedOrigin+'/feeds/cached/'+key,
  async request(path){
    const response=await fetch(feedOrigin+'/feeds/'+path,{credentials:'omit',referrerPolicy:'no-referrer',
      mode:'cors',redirect:'error',cache:path==='revision.json'?'no-store':'default',signal:AbortSignal.timeout(20000)});
    if(response.status!==200)throw Error('Feed unavailable');
    return response;
  }
};
export async function published(key,options){
  if(!feedOrigin||DISCONNECTED)return;
  const {readFeed}=await import('./feed-reader.mjs');
  return readFeed(feeds,key,options);
}

export async function launchSites(){
  const sites=await published('sites');
  if(sites)return sites.value;
  const response=await fetch('/orbit-assets/spaceports/sites.geojson');
  if(!response.ok)throw Error('Missing spaceport catalog');
  return response.json();
}

export async function reliefGrid(key,options) {
  const response=await fetch('/orbit-relief/'+key+(staticSite?'.bin.gz':''),options);
  if(!response.ok)throw Error('Missing elevation grid '+key);
  const bytes=new Uint8Array(await response.arrayBuffer());
  if(staticSite && bytes[0]===31 && bytes[1]===139){
    const raw=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(raw).arrayBuffer());
  }
  return bytes;
}

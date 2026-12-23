// Replaced by the file-only build. No hostname or network probes.
export const staticSite = false;
// Set only in a verified intranet build. A URL parameter cannot switch modes.
export const DISCONNECTED = false;
export const offlineCloud = null;
export const feedOrigin = '';
// Local installations keep the full asset set. The Pages build selects
// individually cleared assets before assembling its upload directory.
export const releaseAssets = {grab:true,meteosat:true,referenceClouds:true};

export async function launchSites(){
  if(feedOrigin){
    const sites=await (await import('./published-feeds.mjs')).published('sites');
    if(sites)return sites.value;
  }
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

import {createHash} from 'node:crypto';
import {gzip} from 'node:zlib';
import {promisify} from 'node:util';
const compress = promisify(gzip);

export function catalogDelta(base,next) {
  const {elements,objects,...metadata} = next;
  const old = new Map(base.elements.map(row=>[row[0],row]));
  const changed = [], order = [], labels = Object.create(null);
  for (const row of elements) {
    const id = row[0], prior = old.get(id);
    order.push(id);
    if (prior !== row && JSON.stringify(prior) !== JSON.stringify(row)) changed.push(row);
    if (JSON.stringify(base.objects[id]) !== JSON.stringify(objects[id])) labels[id] = objects[id];
  }
  return {from:base.version,metadata,changed,labels,order};
}

function snapshot(bytes) {
  const path = '/catalog/'+createHash('sha256').update(bytes).digest('hex')+'.json';
  let zipped;
  return {path,bytes, gzip() {
    return zipped ??= compress(bytes,{level:4}).catch(error=>{zipped=null;throw error;});
  }};
}

export function catalogPublisher() {
  let previous, full, delta, head;
  return {
    publish(feed,incremental) {
      const prior = previous;
      full = snapshot(Buffer.from(JSON.stringify(feed)));
      delta = null;
      if (incremental && prior) {
        const bytes = Buffer.from(JSON.stringify(catalogDelta(prior,feed)));
        if (bytes.length < full.bytes.length * 0.8) delta = snapshot(bytes);
      }
      previous = incremental ? feed : null;
      head = {version:feed.version,count:feed.elements.length,full:full.path,
        ...(delta && {delta:delta.path,from:prior.version})};
    },
    get head(){return head;},
    find(path) {
      if (path === '/api/catalog' || path === full.path) return full;
      if (path === delta?.path) return delta;
    },
  };
}

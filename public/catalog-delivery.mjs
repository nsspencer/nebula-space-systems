// Only immutable feed rows cross this boundary. Propagation stays in the viewer.
export function applyDelta(base, delta) {
  if (delta.from !== base.version) throw Error('Catalog baseline changed');
  const rows = new Map(base.elements.map(row => [row[0],row]));
  for (const row of delta.changed) rows.set(row[0],row);
  const objects = Object.create(null);
  const elements = delta.order.map(id => {
    const row = rows.get(id);
    const labels = delta.labels[id] ?? base.objects[id];
    if (!row || !labels || Object.hasOwn(objects,id)) throw Error('Incomplete catalog patch');
    objects[id] = labels;
    return row;
  });
  return {...delta.metadata,elements,objects};
}

export async function fetchRevision(head, base, read) {
  if (base?.version === head.version) return base;
  if (base && head.delta && head.from === base.version) {
    try {
      const feed = applyDelta(base,await read(head.delta));
      if (feed.version === head.version && feed.elements.length === head.count) return feed;
    } catch { /* A discarded baseline can always be replaced with the full snapshot. */ }
  }
  const feed = await read(head.full);
  if (feed.version !== head.version || feed.elements.length !== head.count) throw Error('Catalog revision mismatch');
  return feed;
}

async function read(path) {
  if (!/^\/catalog\/[a-f0-9]{64}\.json$/.test(path)) throw Error('Invalid catalog address');
  const response = await fetch(path,{signal:AbortSignal.timeout(45000)});
  if (!response.ok) throw Error('Snapshot unavailable');
  return response.json();
}

export function catalogReader() {
  let store;
  const key = '/catalog/last-usable';
  return async function load(first) {
    let base;
    try {
      store ??= await caches.open('orbital-field-catalog-v1');
      const saved = await store.match(key);
      if (saved) {
        const candidate = await saved.json();
        if (candidate.elements?.length && candidate.objects && candidate.sources &&
            Number.isSafeInteger(candidate.version)) base = candidate;
      }
    } catch { /* Browser storage may be disabled. */ }
    // The first EventSource notification carries the authoritative version.
    if (first && base) return {...base,cached:true};
    const response = await fetch('/api/catalog/head',{cache:'no-store',signal:AbortSignal.timeout(15000)});
    if (!response.ok) throw Error('Catalog index unavailable');
    const head = await response.json();
    const feed = await fetchRevision(head,base,read);
    return {...feed,save: async () => {
      if (!store || feed === base || !feed.elements.length) return;
      try { await store.put(key,new Response(JSON.stringify(feed))); } catch { /* quota */ }
    }};
  };
}

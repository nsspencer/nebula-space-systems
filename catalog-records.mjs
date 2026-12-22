import {catalogInputs} from './elements.mjs';

export function catalogRecords(sources,labels,offline,version) {
  const { elements, pushFallbacks } = catalogInputs(sources.full.elements, sources.active.elements, sources.push.elements);
  const fullDetails = new Map(sources.full.elements.map(record => [record[0], record]));
  const objects = Object.create(null);
  for (const record of elements) {
    const id = record[0];
    const full = fullDetails.get(id);
    const [owner, type, purposes] = labels.objects[id] ?? [];
    objects[id] = [owner || full?.[13] || '', type || full?.[12] || '', purposes ?? [], full?.[14] || ''];
  }
  const metadata = Object.entries(sources).filter(([key, source]) => key !== 'push' || source.elements.length).map(([key, source]) => ({
    key, label: source.label, count: source.elements.length, publishedAt: source.publishedAt, error: source.error,
  }));
  return {elements,pushFallbacks,objects,owners:labels.owners,labelsDate:labels.generatedAt,sources:metadata,offline,version};
}

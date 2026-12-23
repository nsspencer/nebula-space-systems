import * as satellite from '/assets/satellite.mjs';
import * as astronomy from '/assets/astronomy.mjs';
import { catalogFacets, celestialBodies, skyFrame, skyHistory } from './astro.mjs';
import { catalogLayers, orbitalSnapshot, searchGlobe, catalogPage, matchFleets, mapHistorySampler } from './orbit-catalog.mjs';
import { catalogPropagator } from './sgp4-batch.mjs';
import { skyEncoder } from './sky-packet.mjs';
import { catalogReader } from './catalog-delivery.mjs';
import {staticSite} from './site-mode.mjs';
const loadRevision = catalogReader();

let catalog = new Map(),overlayIds=new Set();
const layers = catalogLayers(satellite);
let history = skyHistory();
let mapHistory = mapHistorySampler();
let markerMask=null;
let encodeSky = skyEncoder();
const engine = catalogPropagator(satellite);
const ready = engine.initialize();

self.onmessage = async ({ data }) => {
  try {
    if(data.type==='sky-markers'){
      markerMask=data.mask;
      return;
    }
    if (data.type === 'catalog' || data.type === 'scenario') {
      let feed, save;
      if (data.type === 'catalog' && staticSite) {
        const {staticCatalog} = await import('./static-catalog.mjs');
        feed = await staticCatalog(data.first,layers.metadata.version);
        if (!feed) {
          self.postMessage({id:data.id,result:{unchanged:true}});
          return;
        }
      } else if (data.type === 'catalog' && data.versioned) {
        try {
          ({save,...feed} = await loadRevision(data.first));
        } catch (error) {
          if (!data.first) throw error;
        }
      }
      if (data.type === 'catalog' && !feed) {
        const response = await fetch('/api/catalog', { cache: 'no-store' });
        if (!response.ok) throw new Error('Catalog server is unavailable');
        feed = await response.json();
      }
      if(data.records?.some(r=>r[16]?.attitudeInputs))await import('./components.mjs');
      await ready;
      const next = feed ? layers.refresh(feed,true) : layers.scenario(data.records,data.isolated);
      if (save && layers.live.size && !layers.metadata.rejectedPushes) void save();
      // Keep initialized WASM batches across identical Studio view changes.
      if(next!==catalog)engine.setCatalog(next);
      if(!feed)overlayIds=new Set(data.markerIds);
      catalog=next;
      mapHistory = mapHistorySampler();
      history = skyHistory();
      encodeSky = skyEncoder();
      self.postMessage({ id: data.id, result: { ...layers.metadata, facets: catalogFacets(catalog), total: catalog.size, propagator: engine.mode } });
    } else if (data.type === 'catalog-groups') {
      self.postMessage({id:data.id,result:matchFleets(layers.live,data.queries,layers.metadata.version)});
    } else if (data.type === 'catalog-page') {
      self.postMessage({ id:data.id, result:catalogPage(data.live?layers.live:catalog,data.filters,data.live?[]:layers.pinnedIds) });
    } else if (data.type === 'globe-find') {
      self.postMessage({ id: data.id, result: searchGlobe(data.live?layers.live:catalog, data.query, 10, data.live?[]:layers.pinnedIds) });
    } else if(data.type==='catalog-proposal'){
      const {version,sources,offline}=layers.metadata;
      self.postMessage({id:data.id,result:{record:layers.record(data.satelliteId,true),metadata:{version,sources,offline}}});
    } else if(data.type==='live-records'){
      self.postMessage({id:data.id,result:data.ids.map(id=>layers.record(id,true))});
    } else if (data.type === 'satellite-info') {
      const id=String(data.satelliteId);
      let info=layers.identity(id);
      if(staticSite&&!info.launchDate&&/^[1-9]\d{0,8}$/.test(id)){
        const {bundledIdentity}=await import('./static-catalog.mjs');
        info=layers.identity(id,await bundledIdentity(id));
      }
      self.postMessage({id:data.id,result:info});
    } else if (data.type === 'ride-elements' || data.type === 'live-elements') {
      self.postMessage({ id: data.id, result: layers.record(data.satelliteId, data.type === 'live-elements') });
    } else if (data.type === 'orbit-frame') {
      const time = Math.trunc(data.time);
      const view = {...data.view,overlayIds};
      const result = orbitalSnapshot(catalog, time, data.satelliteId, view, data.trails, engine.at(time));
      const transfer = [result.heads.buffer, (result.ids ?? result.lines).buffer];
      if (view.globe) {
        result.mapHistory = mapHistory(result, catalog, view.mapTrailSeconds,
          t => orbitalSnapshot(catalog, t, null, view, false, engine.at(t)));
        if (result.mapHistory) transfer.push(result.mapHistory.states.buffer);
      }
      if(result.rideKeys)transfer.push(result.rideKeys.buffer);
      self.postMessage({ id: data.id, result }, transfer);
    } else {
      const frame = skyFrame(catalog, data.observer, data.time, engine.at(data.time), {
        ...data.options, filters:markerMask?{...data.options.filters,markerMask}:data.options.filters,
        history: data.options.margin ? history : undefined,
      });
      frame.bodies = celestialBodies(data.observer, data.time, astronomy);
      // Send one lightweight set of elements only when the sky has guides.
      // Project trajectories can contain long ephemerides and stay in Studio.
      if(data.options.guide&&(frame.featured||data.options.chosen)){
        const row=layers.record(frame.featured?.id??data.options.chosen);
        if(row&&!row[16])frame.guideRecord=row;
      }
      if (data.packed) {
        const result = encodeSky(frame, data.spare);
        self.postMessage({ id: data.id, result }, [result.heads.buffer, result.knots.buffer]);
      } else self.postMessage({ id: data.id, result: frame });
    }
  } catch (error) {
    self.postMessage({ id: data.id, error: error.message });
  }
};

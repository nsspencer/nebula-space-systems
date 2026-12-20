// The selected beam uses the same commanded axes, gimbal and rate-limited
// boresight as the Workbench. Geometry stays in a reusable GPU buffer.
import * as THREE from 'three';
import * as library from '/assets/satellite.mjs';
import * as astronomy from '/assets/astronomy.mjs';
import {createEvaluator} from './components.mjs';
import {temeToEarthFixed} from './forces.mjs';
import {boundaryRay,pairedProfile,rectangularRay,beamFrame,beamDisplayEndpoint} from './instrument-math.mjs';
import {chainResults,serviceWindows,serviceAt} from './chain-model.mjs';
import {calculationDefaults} from './workspace-view.mjs';
import {EARTH_RADIUS_KM as R} from './orbit-camera.mjs';
import {locationAt} from './geography.mjs';
import {phases} from './attitude-history.mjs';
import {compose,unit,cross,rotate,resolve} from './component-math.mjs';
import {fieldMargin} from './instrument-math.mjs';
import {drivePhases,obstructions,rayMargin} from './gimbal.mjs';

const world=p=>new THREE.Vector3(p.x/R,p.z/R,-p.y/R);
function fixed([x,y,z],t,forces){
  return temeToEarthFixed({position:{x,y,z}},t,forces,library).position;
}
export function instrumentLayer(ctx,n,pin){
  const project=ctx.project,g=ctx.graph,group=new THREE.Group();
  const evaluator=createEvaluator({project,library,astronomy,objects:g.objects});
  const id=n.id;
  const history=n.device?.history;
  const mechanism=g.items.get(id+'-axis')?.params;
  const joint=mechanism?.mountModel==='joints',shapes=joint?obstructions(mechanism.obstructions):[];
  const label=(history||joint)&&ctx.root?ctx.el(ctx.statusHost??ctx.root,'output','','sd-attitude-status'):null;
  if(label){label.hidden=true;label.setAttribute('aria-live','off');}
  let disposed=false,last,failed=false;
  function lines(capacity,color,opacity){
    const geometry=new THREE.BufferGeometry();
    const attr=new THREE.BufferAttribute(new Float32Array(6*capacity),3).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('position',attr);geometry.setDrawRange(0,0);
    const material=new THREE.LineBasicMaterial({color,transparent:true,opacity,depthWrite:false,toneMapped:false});
    // Bias the logarithmic depth only. Shortening the beam itself displaced
    // its edge by over a kilometer at 20° off nadir.
    if(n.device)material.onBeforeCompile=shader=>{
      shader.vertexShader=shader.vertexShader.replace('#include <logdepthbuf_vertex>',`
        #include <logdepthbuf_vertex>
        #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
          vFragDepth -= min(0.00055, 0.05 * max(0., gl_Position.w));
        #endif
      `);
    };
    const mesh=new THREE.LineSegments(geometry,material);
    mesh.frustumCulled=false;mesh.renderOrder=25;group.add(mesh);
    let count=0;
    return {add(a,b){a.toArray(attr.array,count*3);b.toArray(attr.array,count*3+3);count+=2;},
      finish(){geometry.setDrawRange(0,count);if(count)attr.needsUpdate=true;count=0;},material};
  }
  // Authored sensor layers are drawn by the shared map/globe compositor.
  // Keep attitude feedback and the spacecraft body command in the main scene.
  const shared=!!(pin&&n.device);
  const edge=!shared&&lines(144,0x63eade,.94),rays=!shared&&lines(16,0x9addee,.46);
  const shadows=!shared&&shapes.length?lines(72*shapes.length,0xff8068,.94):null;
  function place(key,t){
    if(key==='earth')return new THREE.Vector3();
    const {point,record}=g.items.get(key);
    if(point){
      const pos=locationAt(point,t);
      return pos&&world(library.geodeticToEcf({latitude:pos.latitude*Math.PI/180,longitude:pos.longitude*Math.PI/180,height:pos.heightKm??0}));
    }
    const value=evaluator.at(key,t);
    return value&&world(fixed(value,t,record[16]?.forces));
  }
  let draw,bodyCommand;
  if(n.chain){
    let windows=[];
    chainResults(ctx,project,id,calculationDefaults(project).eventStep)
      .then(all=>{
        if(disposed)return;
        windows=serviceWindows(all.yes,all.routes);last=undefined;
      }).catch(e=>{if(!disposed)ctx.say(e.message,true);});
    draw=t=>{
      const active=serviceAt(windows,t);
      if(!active)return;
      const nodes=n.chain.paths[active.path].nodes;
      const points=nodes.map(key=>place(key,t));
      for(let j=1;j<points.length;j++)if(points[j-1]&&points[j])edge.add(points[j-1],points[j]);
    };
  }else{
    const {parent,target}=n.device,owner=g.items.get(parent),other=g.items.get(target);
    const forces=(owner.record??other.record)?.[16]?.forces;
    const field=g.items.get(id+'-cone'),range=g.items.get(id+'-visible')?.params.maxRangeKm;
    const profile=field.params.shape==='custom'?pairedProfile(field.params.profile,'field'):null;
    const hasHorizontal=g.items.has(id+'-horizontal');
    const phaseAt=t=>evaluator.pointingStatus(id+'-ready',Math.round(t));
    function status(t){
      const phase=phaseAt(t);
      if(label){
        const v=evaluator.attitudeSample(history,Math.round(t));
        label.hidden=false;
        label.classList.toggle('blocked',phase!=='ready');
        label.textContent=n.name+' · '+phases[phase]+(v?' · error '+v.error.toFixed(2)+'° · '+v.rate.toFixed(2)+'°/s · hinge '+v.hinge.toFixed(1)+'°':'');
      }
      return phase;
    }
    if(history)bodyCommand=(trackId,t)=>{
      if(parent!=='sat:'+trackId)return;
      status(t);
      const sample=evaluator.attitudeSample(history,Math.round(t));
      if(sample)return {primary:fixed(sample.axes[2],t,forces),reference:fixed(sample.axes[0],t,forces),realized:true};
    };
    draw=t=>{
      let blocked=history&&status(t)!=='ready';
      const sample=joint&&evaluator.mountSample(id+'-axis',t);
      if(joint){
        const obscured=shapes.length&&evaluator.at(id+'-body-clear',t)===false;
        blocked=blocked||!sample||!sample.ready||obscured;
        if(label){
          const info=sample?'Az / tilt / roll · '+sample.joints.q.map(v=>v.toFixed(1)+'°').join(' / ')+
            (sample.scheduled?' · '+(sample.task?.name??'Drive')+' · '+drivePhases[sample.phase]:'')+
            (sample.error==null?'':' · error '+sample.error.toFixed(2)+'°')+(sample.unreachable?' · Outside joint travel':'')+
            (obscured?' · Target obstructed':''):'No mount attitude';
          label.hidden=false;
          label.classList.toggle('blocked',!!blocked||!!sample?.unreachable);
          label.textContent=(history?label.textContent:n.name)+' · '+info;
        }
      }
      if(shared)return;
      const p=place(parent,t),q=place(target,t);
      if(!p||!q)return;
      const frame=beamFrame(evaluator,id,field,t,hasHorizontal);
      if(!frame)return;
      const {config}=frame;
      const axes=frame.axes.map(axis=>{
        const {x,y,z}=fixed(axis,t,forces);
        return [x,y,z];
      });
      const guide=p.distanceTo(q)*R;
      const origin=[p.x*R,-p.z*R,p.y*R];
      const end=ray=>{
        const [x,y,z]=beamDisplayEndpoint(origin,ray,range,guide);
        return world({x,y,z});
      };
      // Draw just the portions of the body silhouette within the
      // instantaneous field. Use parent axes, never the slewed device axes.
      const body=shadows&&sample&&sample.frame.map(axis=>{
        const {x,y,z}=fixed(axis,t,forces);return [x,y,z];
      });
      if(body)for(const shape of shapes){
        const center=unit(compose(body,shape.direction));
        const hinge=unit(cross(center,Math.abs(center[2])<.95?[0,0,1]:[1,0,0]));
        const first=rotate(center,hinge,shape.angle);
        let prev;
        for(let i=0;i<=72;i++){
          const ray=rotate(first,center,5*i);
          const point=fieldMargin(axes[2],axes[0],ray,config,profile)>=0?end(ray):null;
          if(prev&&point)shadows.add(prev,point);
          prev=point;
        }
      }
      const inside=evaluator.at(field.id,t);
      edge.material.color.setHex(blocked?0xff8068:inside?0x63eade:0xf5b266);
      let prev;
      const rectangle=config.shape==='rectangle',steps=rectangle?128:120;
      for(let i=0;i<=steps;i++){
        const f=(i%32)/16-1,side=Math.floor(i/32)%4;
        const ray=rectangle?rectangularRay(axes,[f,1,-f,-1][side],[-1,f,1,-f][side],config):
          boundaryRay(axes,3*i,config,profile);
        const point=body&&rayMargin(shapes,resolve(body,ray))<=1e-10?null:end(ray);
        if(prev&&point)edge.add(prev,point);
        if(point&&i<steps&&i%(rectangle?8:10)===0)rays.add(p,point);
        prev=point;
      }
      if(!body||sample.clearance>1e-10)edge.add(p,end(axes[2]));
    };
  }
  return {group,bodyCommand,update(time){
    const t=Math.round(time);
    if(t===last||disposed||failed)return;
    last=t;
    try{
      const show=pin?.effects?.length?!!ctx.camera.equipmentStyle(pin,t):!pin?.when||evaluator.at(pin.when,t)===true;
      group.visible=show;
      if(show)draw(t);else if(label)label.hidden=true;
    }catch(e){failed=true;ctx.say('Instrument overlay · '+e.message,true);}
    if(!shared){edge.finish();rays.finish();shadows?.finish();}
  },dispose(){
    disposed=true;
    label?.remove();
    for(const mesh of group.children){mesh.geometry.dispose();mesh.material.dispose();}
    group.clear();
  }};
}

import * as THREE from 'three';
import * as lib from '/assets/satellite.mjs';
import {busPointing,satelliteRecord,stateAt,busDriveTasks} from './astro.mjs';
import {temeToEarthFixed} from './forces.mjs';
import {locationAt,movingStation} from './geography.mjs';
import {beamEndpoint} from './instrument-math.mjs';
import {EARTH_RADIUS_KM as R} from './orbit-camera.mjs';
import {drivePhases} from './gimbal.mjs';
import {antennaDrive,prepareAntenna,mountBasis,mountAt} from './rf-antenna.mjs';

const rad=Math.PI/180,vec=(...a)=>new THREE.Vector3(...a),xyz=p=>vec(p.x,p.y,p.z);
const colors=[0xffc878,0x64ebe1,0x7bb4ff,0xbf9af3,0xf597ab,0xdef59b];
const palette=[0x154174,0x2883bd,0x4ddddc,0xfce298,0xff8a58].map(c=>new THREE.Color(c));
function mixed(x,c){
  const r=4*Math.max(0,Math.min(1,x)),i=Math.min(3,Math.floor(r));
  return c.copy(palette[i]).lerp(palette[i+1],r-i);
}
export function freePattern(object){
  object.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});
  object.removeFromParent();
}
const basis=([x,y,z])=>new THREE.Matrix4().makeBasis(x,y,z);
const mount=(az,off,roll=0)=>basis(mountBasis(az,off,roll).map(v=>vec(...v)));
const unit=(az,t)=>vec(Math.cos(az)*Math.sin(t),Math.sin(az)*Math.sin(t),Math.cos(t));
const polar=d=>[Math.atan2(d.y,d.x)/rad,Math.atan2(Math.hypot(d.x,d.y),d.z)/rad];
// A dense patch around the expected main lobe keeps narrow dishes legible.
// The link calculator evaluates the analytic function directly at each ray.
export function patternSurface(raw,frequency,project=false,contoursOnly=false){
  const {config:p,read}=prepareAntenna(raw),f=frequency??p.frequencyMHz,lambda=299.792458/f;
  const hint=p.model==='parabolic'?59*lambda/p.diameterM:p.model==='horn'?51*lambda/Math.max(p.widthM,p.heightM):
    p.model==='array'?51*p.frequencyMHz/f/Math.max(p.rows*p.spacingY,p.columns*p.spacingX):17;
  const patch=Math.min(72,Math.max(.0001,hint*3.2));
  const axis=p.model==='array'?mount(p.steerAzDeg,Math.asin(Math.min(1,Math.sin(p.steerOffDeg*rad)*p.frequencyMHz/f))/rad):null;
  const cols=120,rows=158,count=(rows+1)*cols,points=new Float64Array(count*3),values=new Float64Array(count);
  const faces=new Uint16Array(rows*cols*6),wires=[];
  let peak=-Infinity;
  const gain=d=>read(f,Math.atan2(d.y,d.x)/rad,Math.atan2(Math.hypot(d.x,d.y),d.z)/rad);
  const v=vec(),from=vec(),to=vec();
  for(let i=0;i<=rows;i++){
    const t=rad*(i<=68?patch*i/68:patch+(180-patch)*(i-68)/(rows-68));
    for(let j=0;j<cols;j++){
      const k=i*cols+j,l=i*cols+(j+1)%cols,az=2*Math.PI*j/cols;
      v.set(Math.cos(az)*Math.sin(t),Math.sin(az)*Math.sin(t),Math.cos(t));
      if(axis)v.applyMatrix4(axis);
      v.toArray(points,3*k);values[k]=gain(v);peak=Math.max(peak,values[k]);
      if(i<rows){const o=6*k;faces[o]=k;faces[o+1]=k+cols;faces[o+2]=l;faces[o+3]=l;faces[o+4]=k+cols;faces[o+5]=l+cols;}
      if(!contoursOnly&&j%10===0&&i<rows)wires.push(k,k+cols);
      if(!contoursOnly&&i%8===0)wires.push(k,l);
    }
  }
  // March triangular faces once in antenna coordinates. Each UTC update
  // reprojects only the extracted gain contours onto the reference ellipsoid.
  const contours=[];
  if(project&&p.showContours)for(const loss of p.contoursDb){
    const level=peak-loss;
    const hit=(a,b)=>{
      from.fromArray(points,3*a);to.fromArray(points,3*b);
      let lo=0,hi=1;
      for(let j=0;j<11;j++){
        const m=(lo+hi)/2;
        if((gain(v.lerpVectors(from,to,m))>=level)===(values[a]>=level))lo=m;else hi=m;
      }
      return v.lerpVectors(from,to,(lo+hi)/2).normalize();
    };
    // Two passes allocate exactly the crossed edges. Keeping packed directions
    // avoids a JS object per ray and leaves complex sidelobes intact.
    let size=0;
    for(let i=0;i<faces.length;i+=3){
      const x=values[faces[i]]>=level,y=values[faces[i+1]]>=level,z=values[faces[i+2]]>=level;
      if(x!==y||x!==z)size+=6;
    }
    let index=0;
    const segments=new Float32Array(size);
    for(let i=0;i<faces.length;i+=3){
      const a=faces[i],b=faces[i+1],c=faces[i+2];
      const x=values[a]>=level,y=values[b]>=level,z=values[c]>=level;
      if(x===y&&y===z)continue;
      const [i0,i1,i2]=x===y?[c,a,b]:y===z?[a,b,c]:[b,c,a];
      hit(i0,i1).toArray(segments,index);hit(i0,i2).toArray(segments,index+3);index+=6;
    }
    contours.push(segments);
  }
  if(contoursOnly)return {peak,contours,config:p};
  const position=new Float32Array(count*3),color=new Float32Array(count*3);
  const tint=new THREE.Color();
  for(let i=0;i<count;i++){
    const s=Math.max(0,1+(values[i]-peak)/p.spanDb);
    v.fromArray(points,3*i).multiplyScalar(.008+.992*s).toArray(position,i*3);
    mixed(s,tint).toArray(color,i*3);
  }
  const surface=new THREE.BufferGeometry(),wire=new THREE.BufferGeometry();
  surface.setAttribute('position',new THREE.BufferAttribute(position,3));
  wire.setAttribute('position',surface.attributes.position);
  surface.setAttribute('color',new THREE.BufferAttribute(color,3));
  surface.setIndex(new THREE.BufferAttribute(faces,1));wire.setIndex(wires);
  surface.computeVertexNormals();
  const material=new THREE.ShaderMaterial({
    vertexColors:true,side:THREE.DoubleSide,toneMapped:false,transparent:true,depthWrite:!project,
    uniforms:{alpha:{value:project ? .68 : 1}},
    vertexShader:`
      varying vec3 tint;
      #include <common>
      #include <logdepthbuf_pars_vertex>
      void main(){
        vec3 n=normalize(normalMatrix*normal);
        tint=color*(.5+.45*abs(dot(n,normalize(vec3(.45,.75,.7)))))+vec3(.13,.22,.32)*pow(1.-abs(n.z),3.);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        #include <logdepthbuf_vertex>
      }`,
    fragmentShader:`
      varying vec3 tint;
      uniform float alpha;
      #include <logdepthbuf_pars_fragment>
      void main(){
        gl_FragColor=vec4(tint,alpha);
        #include <logdepthbuf_fragment>
        #include <colorspace_fragment>
      }`
  });
  const object=new THREE.Group(),mesh=new THREE.Mesh(surface,material);
  mesh.renderOrder=23;
  const grid=new THREE.LineSegments(wire,new THREE.LineBasicMaterial({color:0x213b55,opacity:.32,transparent:true,toneMapped:false,depthWrite:false}));
  grid.renderOrder=24;object.add(mesh,grid);
  // Read the exact plotted mesh, including nonuniform main-lobe sampling.
  // Do not retain the direction array for live globe layers.
  const samples=project?undefined:{count:values.length,rowAt:i=>{
    const [az,off]=polar(v.fromArray(points,3*i));
    return [f,(az+360)%360,off,values[i]];
  }};
  return {object,mesh,peak,contours,truncated:false,read:gain,config:p,gain:read,samples};
}

function frameReader(item,bus=false){
  if(!item)return;
  if(item.point)return time=>{
    if(item.point.geometry?.kind==='route'){
      const moving=movingStation(item.point,time,lib,true);
      if(!moving)return;
      const [front,right,down]=moving.body;
      return {origin:xyz(moving.fixed),axes:basis([vec(...front),vec(...right),vec(...down).negate()])};
    }
    const p=locationAt(item.point,time);if(!p)return;
    const latitude=p.latitude*rad,longitude=p.longitude*rad;
    const origin=xyz(lib.geodeticToEcf({latitude,longitude,height:p.heightKm??0}));
    const up=unit(longitude,Math.PI/2-latitude),east=vec(-Math.sin(longitude),Math.cos(longitude),0);
    return {origin,axes:basis([vec().crossVectors(up,east),east,up])};
  };
  const orbit=satelliteRecord(item.record,lib);
  return time=>{
    const state=stateAt(orbit,time,lib);if(!state?.velocity)return;
    const fixed=position=>xyz(temeToEarthFixed({position},time,item.record[16]?.forces,lib).position);
    if(bus){
      const pose=busPointing(orbit,time,lib,state);
      if(!pose)return;
      const x=fixed(vec(...pose.reference)),z=fixed(vec(...pose.primary));
      return {origin:fixed(state.position),axes:basis([x,vec().crossVectors(z,x),z])};
    }
    const origin=fixed(state.position),z=origin.clone().normalize().negate(),y=vec().crossVectors(z,fixed(state.inertialVelocity??state.velocity)).normalize();
    return {origin,axes:basis([vec().crossVectors(y,z),y,z])};
  };
}
const world=v=>vec(v.x,v.z,-v.y).multiplyScalar(1/R);
function contourLine(group,rays,tint){
  const geometry=new THREE.BufferGeometry(),data=new THREE.BufferAttribute(new Float32Array(rays.length),3).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position',data);geometry.setDrawRange(0,0);
  const material=new THREE.LineBasicMaterial({color:tint,opacity:.99,transparent:true,depthWrite:false,toneMapped:false});
  material.onBeforeCompile=shader=>{
    shader.vertexShader=shader.vertexShader.replace('#include <logdepthbuf_vertex>',`
      #include <logdepthbuf_vertex>
      #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
        vFragDepth -= min(.00055,.05 * max(0., gl_Position.w));
      #endif`);
  };
  const line=new THREE.LineSegments(geometry,material);line.renderOrder=26;line.frustumCulled=false;group.add(line);
  return (origin,matrix)=>{
    let count=0;
    projectContour(rays,origin,matrix,(a,b)=>{
      data.setXYZ(count++,a[0]/R,a[2]/R,-a[1]/R);data.setXYZ(count++,b[0]/R,b[2]/R,-b[1]/R);
    });
    geometry.setDrawRange(0,count);
    if(count)data.needsUpdate=true;
    return count;
  };
}
function antennaPose(ctx,node,p){
  const own=ctx.graph.items.get(node.refs.parent),position=frameReader(own,node.antenna.mountFrame==='bus');
  const target=p.law==='track'&&frameReader(ctx.graph.items.get(node.refs.target));
  const drive=antennaDrive(p,Math.max(p.slewEpoch??ctx.project?.start??own?.record?.[2]??0,own?.record?.[16]?.start??-Infinity),Infinity,t=>{
    const a=position?.(t),b=target&&target(t);
    return a&&b?polar(b.origin.sub(a.origin).applyMatrix4(a.axes.transpose())):null;
  },busDriveTasks(own?.record&&p.driveSource&&p.driveSource!=='calendar'?satelliteRecord(own.record,lib):null,lib,p));
  const local=mount(p.mountAzDeg,p.mountOffDeg,p.rollDeg);
  return time=>{
    const state=position?.(time),other=target&&target(time);
    if(!state||target&&!other)return {error:'Outside trajectory'};
    const {origin,axes}=state;
    const detail=[];
    if(drive&&(other||p.law==='local')){
      const row=drive.at(time);
      if(!row)return {error:'Outside drive history'};
      axes.multiply(basis(row.axes.map(axis=>vec(...axis))));
      detail.push(row.rate.toFixed(2)+'°/s'+(row.error==null?'':' · '+row.error.toFixed(2)+'° error'));
      if(row.scheduled)detail.push((row.task?.name??'Drive')+' · '+drivePhases[row.phase]);
      if(row.joints){
        detail.push('Az / tilt / roll · '+row.joints.q.map(v=>v.toFixed(1)+'°').join(' / '));
        if(row.unreachable)detail.push('Outside joint travel');
        if(row.clearance<=0)detail.push('Boresight obstructed');
      }
    }else if(other){
      const localRay=other.origin.sub(origin).applyMatrix4(axes.clone().transpose());
      const [az,off]=polar(localRay),max=p.trackLimitDeg??180;
      axes.multiply(mount(az,Math.min(max,off)));
      if(off>max)detail.push('Tracking limit');
    }
    if(!drive||(!other&&p.law==='track'))axes.multiply(p.mountHistory?mount(...mountAt(p,time)):local);
    return {origin,axes,detail,target};
  };
}
// Gain cuts use the analytic or measured reader directly. No sphere,
// tessellation, GPU resources or viewport state are needed for inspection.
export function antennaInspector(ctx,node){
  const {config:p,read}=prepareAntenna(node.antenna);
  const frequency=node.displayFrequencyMHz??p.frequencyMHz;
  const pose=antennaPose(ctx,node,p);
  const width=p.model==='parabolic'?59*299.792458/frequency/p.diameterM:
    p.model==='horn'?51*299.792458/frequency/Math.max(p.widthM,p.heightM):null;
  let cuts;
  return (time,extentDeg)=>{
    const span=extentDeg??(width?Math.min(180,width*2.5):90);
    if(!Number.isFinite(span)||span<=0||span>180)throw Error('Choose a gain cut extent above 0° and up to 180°.');
    if(!cuts||cuts.extentDeg!==span){
      const samples=[];
      for(let j=-180;j<=180;j++){
        const offset=j/180*span,off=Math.abs(offset),az=j<0?180:0;
        samples.push([offset,read(frequency,az,off),read(frequency,az+90,off)]);
      }
      cuts={extentDeg:span,samples};
    }
    const info={kind:'antenna',model:p.model,parent:node.refs.parent,law:p.law,frequencyMHz:frequency,
      boresightDbi:read(frequency,0,0),showPattern:p.showPattern,showContours:p.showContours,
      contoursDb:p.contoursDb,cuts,positionAvailable:false};
    const {origin,axes,detail,error}=pose(time);
    if(error)return {...info,error};
    const axis=vec().setFromMatrixColumn(axes,2).normalize();
    info.positionAvailable=true;
    info.originKm=origin.toArray();info.boresight=axis.toArray();
    info.interceptKm=beamEndpoint(info.originKm,info.boresight);
    if(p.mountHistory&&(time<p.mountHistory[0][0]||time>p.mountHistory.at(-1)[0]))detail.push('Holding mount endpoint');
    if(p.samples&&(frequency<p.samples[0][0]||frequency>p.samples.at(-1)[0]))detail.push('Holding frequency endpoint');
    if(p.law==='track'&&!node.refs.target)detail.push('Local preview · no tracking target');
    info.detail=detail;
    return info;
  };
}
// Shared WGS84 projection for the Three.js globe and canvas maps.
function projectContour(rays,origin,matrix,segment){
  const p=origin.toArray(),ray=vec(),buf=[];
  for(let i=0;i<rays.length;i+=6){
    const a=beamEndpoint(p,ray.fromArray(rays,i).applyMatrix4(matrix).toArray(buf));
    if(!a)continue;
    const b=beamEndpoint(p,ray.fromArray(rays,i+3).applyMatrix4(matrix).toArray(buf));
    if(b)segment(a,b);
  }
}
export function antennaFootprints(ctx,node){
  const own=ctx.graph.items.get(node.refs.parent);
  if(!own?.record||!node.antenna.showContours)return ()=>[];
  const data=patternSurface(node.antenna,node.displayFrequencyMHz,true,true);
  const pose=antennaPose(ctx,node,data.config);
  const buffers=data.contours.map(rays=>new Float64Array(rays.length));
  let last,counts=[];
  return (time,spec)=>{
    const t=Math.round(time);
    if(t!==last){
      const {origin,axes}=pose(t);
      counts=data.contours.map((rays,i)=>{
        let count=0;
        if(origin)projectContour(rays,origin,axes,(a,b)=>{
          buffers[i].set(a,count);buffers[i].set(b,count+3);count+=6;
        });
        return count;
      });
      last=t;
    }
    const result=[];
    for(let i=0;i<buffers.length;i++)if(counts[i])result.push({
      segments:buffers[i].subarray(0,counts[i]),surface:true,
      color:'#'+colors[i].toString(16).padStart(6,'0'),width:spec.width,opacity:spec.opacity,
      text:spec.label?(spec.caption||node.name)+' · −'+data.config.contoursDb[i]+' dB':''
    });
    return result;
  };
}
export function antennaLayer(ctx,node,enabled){
  const group=new THREE.Group();
  const own=ctx.graph.items.get(node.refs.parent);
  const data=patternSurface(node.antenna,node.displayFrequencyMHz,!!own?.record),p=data.config;
  const frequency=node.displayFrequencyMHz??p.frequencyMHz;
  const pose=antennaPose(ctx,node,p);
  const contours=data.contours.map((rays,i)=>contourLine(group,rays,colors[i]));
  const host=ctx.statusHost??ctx.root;
  const stack=host&&(host.querySelector('.rf-antenna-captions')??ctx.el(host,'div','','sd-attitude-status rf-antenna-captions'));
  const label=stack?ctx.el(stack,'output','','rf-antenna-caption'):null;
  data.object.matrixAutoUpdate=false;data.object.visible=p.showPattern;group.add(data.object);
  let last,failed=false,lastStatus,previousAlpha=1;
  const baseAlpha=data.mesh.material.uniforms.alpha.value;
  const lines=[];
  group.traverse(child=>{if(child.isLineSegments)lines.push([child.material,child.material.opacity]);});
  function setOpacity(factor){
    if(factor===previousAlpha)return;
    previousAlpha=factor;
    data.mesh.material.uniforms.alpha.value=baseAlpha*factor;
    for(const [material,opacity] of lines)material.opacity=opacity*factor;
  }
  function status(message){
    if(!label||lastStatus===message)return;
    lastStatus=message;label.replaceChildren();
    ctx.el(label,'span',node.name+' · '+frequency+' MHz · '+data.peak.toFixed(1)+' dBi peak');
    if(message)ctx.el(label,'span',message);
    for(let i=0;i<contours.length;i++){
      const mark=ctx.el(label,'span','−'+p.contoursDb[i]+' dB');
      mark.style.color='#'+colors[i].toString(16).padStart(6,'0');
    }
  }
  return {group,setOpacity,update(t){
    const time=Math.round(t);if(last===time||failed)return;last=time;
    try{
      if(enabled){
        group.visible=enabled(time);
        if(label)label.hidden=!group.visible;
        if(!group.visible)return;
      }
      const {origin,axes,detail,target,error}=pose(time);
      group.visible=!error;
      if(error){status(error);return;}
      const transform=new THREE.Matrix4().makeRotationX(-Math.PI/2).multiply(axes);
      data.object.matrix.copy(transform).scale(vec(1,1,1).multiplyScalar(p.scaleKm/R)).setPosition(world(origin));
      data.object.matrixWorldNeedsUpdate=true;
      let count=0;for(const draw of contours)count+=draw(origin,axes);
      if(p.mountHistory&&(time<p.mountHistory[0][0]||time>p.mountHistory.at(-1)[0]))detail.push('Holding mount endpoint');
      if(p.samples&&(frequency<p.samples[0][0]||frequency>p.samples.at(-1)[0]))detail.push('Holding frequency endpoint');
      if(p.law==='track'&&!target)detail.push('Local preview · choose a linked path to track');
      if(contours.length&&!count)detail.push('No contour intersects Earth');
      if(!contours.length&&!p.showPattern)detail.push('Display off');
      status(detail.join(' · '));
    }catch(e){failed=true;group.visible=false;ctx.say('Antenna overlay · '+e.message,true);}
  },dispose(){failed=true;label?.remove();if(!stack?.childElementCount)stack?.remove();freePattern(group);group.clear();}};
}

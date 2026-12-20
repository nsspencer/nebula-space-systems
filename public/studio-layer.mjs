import * as THREE from 'three';
import * as library from '/assets/satellite.mjs';
import * as astronomy from '/assets/astronomy.mjs';
import {createEvaluator} from './components.mjs';
import {temeToEarthFixed} from './forces.mjs';
import {sampleIndex,passIndex} from './studio-time.mjs';
import {EARTH_RADIUS_KM as R} from './orbit-camera.mjs';

const world=({x,y,z})=>new THREE.Vector3(x/R,z/R,-y/R);
function fixed(v,gmst,time,forces) {
  return world(temeToEarthFixed({position:{x:v[0],y:v[1],z:v[2]}},time,forces,library,gmst).position);
}
function layer() {
  const group=new THREE.Group();
  return {group,update(){},dispose(){group.traverse(o=>{o.geometry?.dispose();o.material?.dispose();});}};
}
export function gridLayer(sites,scale) {
  const l=layer(),positions=new Float32Array(3*sites.length);
  sites.forEach((p,i)=>{
    const v=world(library.geodeticToEcf({longitude:p.longitude*Math.PI/180,latitude:p.latitude*Math.PI/180,height:Math.max(0,p.heightKm??0)}));
    v.toArray(positions,i*3);
  });
  const geometry=new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));
  const colors=new THREE.BufferAttribute(new Float32Array(3*sites.length),3).setUsage(THREE.DynamicDrawUsage);
  // WebGL reserves the largest value for primitive restart. A dense global
  // grid must keep its northern rows instead of wrapping indices at 65,536.
  const Index=sites.length>65535?Uint32Array:Uint16Array;
  const indices=new THREE.BufferAttribute(new Index(sites.length),1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('color',colors);
  geometry.setIndex(indices);
  // Reuse geometry, palette and GPU buffers throughout playback. Missing
  // samples are left out of the index rather than rendered as zero.
  const palette=new Map();
  l.recolor=scale=>{
    let count=0,changed=false;
    for(let i=0;i<sites.length;i++) {
      const value=scale.valueOfSite?scale.valueOfSite(sites[i]):sites[i].value;
      if(!Number.isFinite(value))continue;
      const rgb=scale.color(value);
      if(!palette.has(rgb))palette.set(rgb,new THREE.Color(rgb));
      palette.get(rgb).toArray(colors.array,i*3);
      if(indices.array[count]!==i)changed=true;
      indices.array[count++]=i;
    }
    if(changed)indices.needsUpdate=true;
    colors.needsUpdate=true;
    geometry.setDrawRange(0,count);
  };
  l.recolor(scale);
  // Depth testing across screen-sized points cuts each marker in half
  // against sloped ground. Test the center ray against the WGS84 ellipsoid
  // once per vertex instead, including elevated sites beyond the limb.
  const material=new THREE.ShaderMaterial({
    uniforms:{diameter:{value:Math.min(2,devicePixelRatio)*(sites.length>5000?3:6)}},
    vertexColors:true,depthWrite:false,depthTest:false,transparent:true,toneMapped:false,
    vertexShader:`
      uniform float diameter;
      varying vec3 tint;
      void main() {
        vec3 axes=vec3(1.,1.00336409,1.);
        vec3 eye=cameraPosition*axes;
        vec3 site=(modelMatrix*vec4(position,1.)).xyz*axes;
        vec3 ray=eye-site;
        vec3 nearest=site+ray*clamp(-dot(site,ray)/max(dot(ray,ray),1.e-12),0.,1.);
        gl_Position=dot(nearest,nearest)<.999999 ? vec4(2.,2.,2.,1.) :
          projectionMatrix*modelViewMatrix*vec4(position,1.);
        gl_PointSize=diameter;
        tint=color;
      }`,
    fragmentShader:`
      varying vec3 tint;
      void main() {
        float alpha=1.-smoothstep(.30,.5,length(gl_PointCoord-.5));
        gl_FragColor=vec4(tint,alpha);
        #include <colorspace_fragment>
      }`,
  });
  const dots=new THREE.Points(geometry,material);
  dots.renderOrder=4;
  l.group.add(dots);
  return l;
}

// Each document owns its resources. The scene only borrows the displayed layers.
export function combineLayers(...sources){
  const children=sources.filter(Boolean);
  if(!children.length)return null;
  const group=new THREE.Group();
  for(const child of children)group.add(child.group);
  return {group,drawFields:children.find(c=>c.drawFields)?.drawFields,bodyCommand:children.find(c=>c.bodyCommand)?.bodyCommand,
    update(t){for(const child of children)child.update(t);},dispose(){group.clear();}};
}
export function intervalTrack(project,graph,id,intervals) {
  const sat=[...graph.walk(id)].find(k=>graph.objects.get(k)?.record);
  if(!sat)return;
  const out=layer(),points=[],e=createEvaluator({project,library,astronomy,objects:graph.objects});
  const duration=intervals.reduce((s,x)=>s+x.end-x.start,0);
  const step=Math.max(10000,Math.ceil(duration/5000));
  for(const span of intervals) {
    let last;
    for(let t=span.start;;t=Math.min(span.end,t+step)){
      const pos=e.at(sat,t);
      const current=pos&&fixed(pos,library.gstime(new Date(t)),t,graph.objects.get(sat).record[16]?.forces);
      if(last&&current)points.push(last,current);
      last=current;
      if(t===span.end)break;
    }
  }
  const geometry=new THREE.BufferGeometry().setFromPoints(points);
  const line=new THREE.LineSegments(geometry,new THREE.LineBasicMaterial({color:0xffc77d,toneMapped:false}));
  line.renderOrder=26;out.group.add(line);return out;
}
export function vectorLayer(project,graph,result) {
  const l=layer();
  const e=createEvaluator({project,library,astronomy,objects:graph.objects});
  const arrows=[];
  for(const channel of result.series.filter(c=>c.type==='vector').slice(0,8)) {
    const n=graph.objects.get(channel.id);
    const body=[...graph.walk(n.id)].map(k=>graph.items.get(k)).find(node=>node.record || node.point);
    const anchor=n.op==='position'?'earth':n.refs.from??n.refs.satellite??n.refs.object??body?.id??'earth';
    const arrow=new THREE.ArrowHelper(new THREE.Vector3(0,1,0),new THREE.Vector3(),1,[0xffcc78,0x7fe8ff,0xbbaeef,0x79f9a7][arrows.length%4]);
    for(const part of [arrow.line,arrow.cone]) {
      part.material.toneMapped=false;
      part.material.transparent=true;
      part.material.depthWrite=false;
      part.renderOrder=30;
    }
    arrows.push({channel,n,anchor,arrow,forces:body?.record?.[16]?.forces});
    l.group.add(arrow);
  }
  if(!arrows.length) return null;
  let last;
  l.update=t=>{
    if (last===t) return;
    last=t;
    const near=sampleIndex(result.times,t),pass=passIndex(result.passes,t);
    const i=result.times[near]>t?near-1:near;
    const exact=result.times[i]===t;
    const f=exact?0:(t-result.times[i])/(result.times[i+1]-result.times[i]);
    const gmst=library.gstime(new Date(t));
    for (const {channel,anchor,arrow,forces} of arrows) {
      arrow.visible=false;
      if(pass<0||i<result.passes[pass].first||(!exact&&i+1>=result.passes[pass].after))continue;
      const a=channel.values[i],b=exact?a:channel.values[i+1];
      if (!a || !b || f<0 || f>1) continue;
      const d=fixed(a.map((x,k)=>x+(b[k]-x)*f),gmst,t,forces);
      const origin=anchor==='earth'?[0,0,0]:e.at(anchor,Math.round(t));
      if (!origin || d.lengthSq()<1e-24) continue;
      const length=channel.unit==='km'?Math.min(2.5,d.length()):.37;
      arrow.position.copy(fixed(origin,gmst,t,forces));
      arrow.setDirection(d.normalize());
      arrow.setLength(length,Math.min(.04,length*.24),Math.min(.019,length*.11));
      arrow.visible=true;
    }
  };
  return l;
}

// An Earth layer is sampled in geodetic coordinates, independently of the
// imagery zoom. Keep the numeric texture intact when changing display styles.
export function earthField(samples,read,step,forcePoints=false){
  let x=Infinity,y=Infinity,e=-Infinity,n=-Infinity,dx=0,dy=0;
  const cell=!forcePoints&&samples.length&&Number.isFinite(samples[0].west);
  if(cell)for(const p of samples){
    x=Math.min(x,p.west);y=Math.min(y,p.south);e=Math.max(e,p.east);n=Math.max(n,p.north);
    dx=Math.max(dx,p.east-p.west);dy=Math.max(dy,p.north-p.south);
  }
  dx=step||dx;dy=step||dy;
  const cols=Math.max(1,Math.ceil((e-x)/dx-1e-7)),rows=Math.max(1,Math.ceil((n-y)/dy-1e-7));
  const aligned=v=>Math.abs(v-Math.round(v))<1e-5;
  const grid=cell&&dx>0&&dy>0&&cols<=8192&&rows<=8192&&cols*rows<=Math.max(26000000,samples.length)&&
    samples.every(p=>aligned((p.west-x)/dx)&&aligned((p.south-y)/dy)&&
      Math.abs(p.east-Math.min(e,p.west+dx))<1e-5&&Math.abs(p.north-Math.min(n,p.south+dy))<1e-5);
  const values=new Float32Array(grid?cols*rows:samples.length).fill(NaN);
  const geometry=grid?new THREE.PlaneGeometry(2,2):new THREE.BufferGeometry();
  const texture=grid?new THREE.DataTexture(values,cols,rows,THREE.RedFormat,THREE.FloatType):null;
  const index=grid?new Uint32Array(samples.length):null;
  if(grid){
    for(let i=0;i<samples.length;i++){
      const p=samples[i];
      index[i]=Math.round((p.south-y)/dy)*cols+Math.round((p.west-x)/dx);
    }
    texture.minFilter=texture.magFilter=THREE.NearestFilter;
  }else{
    const coords=new Float32Array(samples.length*3);
    for(let i=0;i<samples.length;i++){
      const p=samples[i];
      coords[3*i]=p.longitude;coords[3*i+1]=p.latitude;coords[3*i+2]=Math.max(0,p.heightKm??0)/R;
    }
    geometry.setAttribute('position',new THREE.BufferAttribute(coords,3));
    geometry.setAttribute('reading',new THREE.BufferAttribute(values,1));
  }
  let fallback,latest=read;
  function update(read){
    latest=read;
    fallback?.update(read);
    for(let i=0;i<samples.length;i++){
      const v=read(samples[i]);values[grid?index[i]:i]=Number.isFinite(v)?v:NaN;
    }
    if(grid)texture.needsUpdate=true;else geometry.attributes.reading.needsUpdate=true;
  }
  update(read);
  const uniforms={
    raster:{value:texture},bounds:{value:new THREE.Vector4(x,y,e,n)},stepDeg:{value:new THREE.Vector2(dx,dy)},
    flatMap:{value:false},rect:{value:new THREE.Vector4()},unitSize:{value:1},
    rangeV:{value:new THREE.Vector2()},ramp:{value:Array.from({length:5},()=>new THREE.Vector3())},
    opacity:{value:1},bands:{value:0},smoothField:{value:false},edges:{value:false},hideOutside:{value:false}
  };
  const material=new THREE.ShaderMaterial({
    transparent:true,depthWrite:false,depthTest:false,toneMapped:false,uniforms,
    defines:grid?{RASTER:1}:{},
    vertexShader:`
    uniform bool flatMap;
    uniform vec4 rect;
    uniform float unitSize;
    varying vec2 screen;
    varying vec3 ray;
    varying float amount;
    #ifndef RASTER
    attribute float reading;
    #endif
    void main(){
      #ifdef RASTER
      gl_Position=vec4(position.xy,0.,1.);
      screen=position.xy;
      ray=vec3(position.x/projectionMatrix[0][0],position.y/projectionMatrix[1][1],-1.)*mat3(viewMatrix);
      #else
      amount=reading;
      gl_PointSize=unitSize;
      if(flatMap){
        float u=fract((position.x+180.)/360.-rect.x+.5);
        gl_Position=vec4((u-.5)/rect.z,(rect.y-(90.-position.y)/180.)/rect.w,0.,1.);
        if(abs(u-.5)>.5)gl_Position.x=4.;
      }else{
        vec2 a=radians(position.xy);
        float k=inversesqrt(1.-.00669438*sin(a.y)*sin(a.y));
        vec3 p=vec3((k+position.z)*cos(a.y)*cos(a.x),(k*.99330562+position.z)*sin(a.y),-(k+position.z)*cos(a.y)*sin(a.x));
        vec3 axes=vec3(1.,1.00336409,1.),v=p*axes,d=cameraPosition*axes-v;
        vec3 foot=v+d*clamp(-dot(v,d)/max(1.e-12,dot(d,d)),0.,1.);
        gl_Position=dot(foot,foot)<.999999?vec4(4.,4.,4.,1.):projectionMatrix*viewMatrix*vec4(p,1.);
      }
      #endif
    }`,
    fragmentShader:`
    uniform bool flatMap,smoothField,edges,hideOutside;
    uniform vec2 stepDeg,rangeV;
    uniform vec3 ramp[5];
    uniform vec4 rect,bounds;
    uniform float opacity,bands;
    uniform highp sampler2D raster;
    varying vec2 screen;
    varying vec3 ray;
    varying float amount;
    #ifdef RASTER
    float sampleAt(vec2 p){
      vec2 dims=vec2(textureSize(raster,0));
      if(abs(bounds.z-bounds.x-360.)<.0001)p.x=mod(p.x,dims.x);
      return texelFetch(raster,ivec2(clamp(p,vec2(0.),dims-1.)),0).r;
    }
    float safe(vec2 p,float fallback){float v=sampleAt(p);return isnan(v)?fallback:v;}
    #endif
    void main(){
      float a=opacity,line=0.,v;
      #ifdef RASTER
      vec2 ll;
      if(flatMap){
        vec2 uv=rect.xy+screen*rect.zw*vec2(1.,-1.);
        if(abs(screen.x*rect.z)>.5||uv.y<0.||uv.y>1.)discard;
        ll=vec2(fract(uv.x)*360.-180.,90.-uv.y*180.);
      }else{
        vec3 axes=vec3(1.,1.00336409,1.);
        vec3 eye=cameraPosition*axes,d=normalize(ray*axes);
        float b=dot(eye,d),disc=b*b-dot(eye,eye)+1.;
        if(b>=0.||disc<0.)discard;
        vec3 normal=normalize((eye-d*(b+sqrt(disc)))*axes);
        ll=degrees(vec2(atan(-normal.z,normal.x),asin(clamp(normal.y,-1.,1.))));
      }
      ll.x=bounds.x+mod(ll.x-bounds.x,360.);
      if(ll.x>=bounds.z||ll.y<bounds.y||ll.y>=bounds.w)discard;
      vec2 p=(ll-bounds.xy)/stepDeg;
      v=sampleAt(floor(p));
      if(isnan(v))discard;
      if(smoothField){
        vec2 corner=floor(p-.5),t=fract(p-.5);
        v=mix(mix(safe(corner,v),safe(corner+vec2(1,0),v),t.x),
          mix(safe(corner+vec2(0,1),v),safe(corner+vec2(1,1),v),t.x),t.y);
      }
      if(edges){
        vec2 width=max(fwidth(p),vec2(.000001));
        vec2 dist=min(fract(p),1.-fract(p))/width;
        line=(1.-smoothstep(.15,.9,min(dist.x,dist.y)))*(1.-smoothstep(.08,.25,max(width.x,width.y)));
      }
      #else
      v=amount;
      if(isnan(v))discard;
      float r=length(gl_PointCoord-.5);
      a*=1.-smoothstep(.36,.5,r);
      line=smoothstep(.29,.41,r);
      #endif
      if(hideOutside&&(v<rangeV.x||v>rangeV.y))discard;
      float t=clamp((v-rangeV.x)/(rangeV.y-rangeV.x),0.,1.);
      if(bands>=2.)t=min(bands-1.,floor(t*bands))/(bands-1.);
      int i=min(3,int(t*4.));
      vec3 rgb=mix(ramp[i],ramp[i+1],t*4.-float(i));
      gl_FragColor=vec4(mix(rgb,vec3(.02,.06,.12),line*.68),a);
    }`
  });
  const mesh=grid?new THREE.Mesh(geometry,material):new THREE.Points(geometry,material);
  mesh.frustumCulled=false;
  const scene=new THREE.Scene();scene.add(mesh);
  return {get grid(){return grid&&!fallback;},update,dispose(){fallback?.dispose();geometry.dispose();texture?.dispose();material.dispose();},
    draw(renderer,camera,map,s,colors,low,high){
      if(grid&&Math.max(rows,cols)>renderer.capabilities.maxTextureSize){
        // Retain samples on devices that cannot upload the full grid.
        fallback??=earthField(samples,latest,step,true);
        return fallback.draw(renderer,camera,map,s,colors,low,high);
      }
      uniforms.flatMap.value=!!map;
      if(map)uniforms.rect.value.set((map.w*.5-map.left)/map.width,(map.h-2*map.top)/map.width,map.w*.5/map.width,map.h/map.width);
      uniforms.unitSize.value=s.size*renderer.getPixelRatio();
      uniforms.rangeV.value.set(low,high);
      uniforms.opacity.value=s.opacity/100;
      uniforms.edges.value=s.edges;uniforms.hideOutside.value=s.clip;
      uniforms.bands.value=s.bands;uniforms.smoothField.value=s.mode==='smooth';
      colors.forEach((c,i)=>uniforms.ramp.value[i].set(parseInt(c.slice(1,3),16)/255,parseInt(c.slice(3,5),16)/255,parseInt(c.slice(5,7),16)/255));
      renderer.render(scene,camera);
    }};
}

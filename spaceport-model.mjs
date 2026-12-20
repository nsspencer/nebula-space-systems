// Original architectural illustrations in local east/up/south axes.
// Export meters, with grade at y = 0 and no display stand.
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';

globalThis.FileReader ??= class {
  readAsArrayBuffer(blob) {
    blob.arrayBuffer().then(result => { this.result = result; this.onloadend(); });
  }
};

const white=0xe1e3df, silver=0x95a2aa, dark=0x26323d, glass=0x293e4f, red=0xbc4937,
  gold=0xfcb23d, concrete=0x808787;

export async function buildModel({id, name, design, terrain, type}) {
  let seed = [...id].reduce((n,c)=>Math.imul(n ^ c.charCodeAt(0),16777619),2166136261);
  const random = () => ((seed = (Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
  const pick = list => list[Math.floor(random()*list.length)];
  const parts = [];
  function part(g,color,x,y,z) {
    g.deleteAttribute('uv');
    g.translate(x,y,z);
    const rgb = new T.Color(color).toArray().map(n=>Math.round(n*255));
    // A little baked shading survives import on viewers without shadows.
    const { position, normal } = g.attributes;
    const bytes = new Uint8Array(position.count*3);
    for(let i=0;i<position.count;i++) {
      const shade = normal.getY(i)>.7 ? 1 : .68+.32*T.MathUtils.smoothstep(position.getY(i),0,1.6);
      for(let k=0;k<3;k++) bytes[i*3+k] = Math.round(rgb[k]*shade);
    }
    g.setAttribute('color',new T.Uint8BufferAttribute(bytes,3,true));
    parts.push(g);
  }
  function box(x,y,z,w,h,d,c) { part(new T.BoxGeometry(w,h,d),c,x,y,z); }
  function drum(x,y,z,r,h,c,rt=r,n=12) {
    part(new T.CylinderGeometry(rt,r,h,n).rotateY(Math.PI/n),c,x,y,z);
  }
  function beam(a,b,w,c) {
    const v = new T.Vector3(...a), end = new T.Vector3(...b), delta=end.clone().sub(v);
    const g = new T.BoxGeometry(w,delta.length(),w);
    g.applyQuaternion(new T.Quaternion().setFromUnitVectors(new T.Vector3(0,1,0),delta.normalize()));
    part(g,c,...v.lerp(end,.5).toArray());
  }
  function ring(x,y,z,r,w,c) {
    part(new T.RingGeometry(r-w,r,32).rotateX(-Math.PI/2),c,x,y,z);
  }
  const sea=design==='sea', air=design==='air';
  const trim=pick([red,0x2879a6,0xff9041,0x159a9d]);
  const shore=['coast','island','tropical'].includes(terrain);
  function mast(x,y,z,h) {
    drum(x,y+h*.5,z,.065,h,white,.036,6);
    for(let j=0;j<3;j++) drum(x,y+h*(.5+j*.2),z,.064,h*.1,red,.064,6);
    drum(x,y+h,z,.088,.12,gold);
  }
  function dome(x,y,z,r) {
    drum(x,y+.08,z,r+.065,.16,dark);
    part(new T.SphereGeometry(r,12,6,0,Math.PI*2,0,Math.PI*.5),white,x,y+.16,z);
  }
  function waterTower(x,z,h) {
    for(const i of [-1,1]) for(const j of [-1,1])
      beam([x+i*.23,0,z+j*.23],[x+i*.15,h,z+j*.15],.06,white);
    drum(x,h,z,.27,.23,silver,.46);
    drum(x,h+.24,z,.46,.27,white);
    drum(x,h+.39,z,.47,.09,trim);
    drum(x,h+.51,z,.46,.16,white,.09);
  }
  function hall(x,y,z,w,h,d,color=trim) {
    box(x,y+.065,z,w+.26,.13,d+.26,dark);
    box(x,y+h*.5,z,w,h,d,white);
    box(x,y+h*.8,z,w+.04,h*.16,d+.04,glass);
    box(x,y+h,z,w+.13,.09,d+.13,color);
    box(x,y+h+.055,z,w-.12,.036,d-.12,silver);
    for (let j=-2;j<=2;j++) {
      box(x+j*w/6,y+h*.8,z,w*.013,h*.17,d+.055,silver);
      box(x+j*w/6,y+h+.08,z,w*.009,.016,d-.2,white);
    }
    for(const side of [-1,1]) for(let j=-1;j<=1;j++)
      box(x+side*(w*.5+.022),y+h*.8,z+j*d/4,.028,h*.17,.031,silver);
    box(x-w*.17,y+h+.14,z,w*.31,.145,d*.48,dark);
    box(x,y+h*.35,z+d/2,w*.58,h*.68,.06,glass);
    box(x,y+h*.33,z+d/2+.04,w*.48,h*.6,.05,silver);
    for (const side of [-1,1]) box(x+side*w*.43,y+h*.37,z+d/2,.085,h*.73,.05,color);
  }
  function tower(x,y,z,h,solid=false,color=red) {
    const w=solid ? .95 : .74, levels=Math.round(h/.95);
    if (solid) {
      box(x,y+h*.5,z,w,h,w,dark);
      box(x,y+h*.5,z+w*.5,w*.54,h,.05,silver);
    }
    for(let j=0;j<levels;j++) {
      const bottom=y+h*j/levels,top=y+h*(j+1)/levels;
      const paint=solid?color:j%2?white:color;
      for(const side of [-1,1]) {
        const t=side*w*.5;
        if(!solid) {
          beam([x-t,bottom,z+t],[x+t,top,z+t],.085,paint);
          beam([x+t,bottom,z+t],[x+t,top,z-t],.085,paint);
        }
        for(const s of [-1,1]) box(x+s*w*.5,(top+bottom)*.5,z+t,.11,top-bottom,.11,paint);
      }
      box(x,top,z,w+.24,.1,w+.24,solid?silver:paint);
    }
    box(x+.23,y+h+.17,z,w+.77,.21,w+.12,white);
    box(x+.23,y+h+.3,z,w+.82,.085,w+.22,color);
    mast(x-.15,y+h+.34,z,.96);
  }
  function pad(x,y,z,r) {
    drum(x,y+.06,z,r,.12,concrete);
    drum(x,y+.13,z,r*.85,.04,dark);
    ring(x,y+.158,z,r*.73,.06,white);
    ring(x,y+.16,z,r*.42,.075,gold);
    for(const s of [-1,1]) box(x+s*r*.72,y+.17,z,.28,.02,.09,gold);
  }

  if (sea) {
    const height=.52+random()*.54;
    for (const s of [-1,1]) {
      box(0,.1,s*1.85,6.38,.38,.74,dark);
      for (const x of [-2.4,0,2.4]) drum(x,height*.5,s*1.85,.29,height,red);
    }
    box(0,height,0,6.48,.23,4.88,gold);
    box(0,height+.13,0,6.38,.08,4.78,glass);
    pad(1.35,height+.17,.52,1.53);
    const building = 1.13+random()*.67;
    hall(-2,height+.17,-.79,1.69,building,2.3);
    if (id==='san-marco'||id==='sea-launch'||id==='jeju') dome(-2,height+building+.25,-.08,.35);
    else hall(-1.92,height+building+.32,-.64,1.13,.53,1.3,white);
    tower(.52,height+.17,-1.33,2.67+random(),id==='sea-launch',trim);
    mast(-2.57,height+.17,1.78,2.55);
    for(let i=0;i<7;i++) box(-2.16+i*.28,height+.19,1.51,.17,.022,.36,white);
  } else if (air) {
    box(1.03,.04,0,1.48,.066,shore?6:8,dark);
    for(let j=-3;j<=3;j++) box(1.03,.08,j*.7,.08,.01,.38,white);
    for(const s of [-1,1]) for(let j=-2;j<=2;j++)
      box(1.03+j*.22,.08,s*(shore?2.62:3.61),.1,.01,.42,white);
    box(-1.42,.043,0,3.49,.046,4.9,concrete);
    hall(-1.72,.06,-1.29,2.41,1+random()*.42,1.89);
    hall(-1.94,.06,.27,1.95,.66,.98);
    const h=2+random();
    drum(-1,h/2,1.75,.42,h,white,.31,8);
    drum(-1,h,1.75,.55,.23,dark,.72,8);
    drum(-1,h+.34,1.75,.64,.48,glass,.8,8);
    drum(-1,h+.63,1.75,.87,.12,trim,.87,8);
    mast(-1,h+.65,1.75,1.21);
    mast(2.52,0,-1.92,1.54);
    box(2.89,1.44,-1.92,.77,.2,.21,red);
    if (id==='mojave'||id==='cornwall') {
      hall(2.87,.06,.31,1.25,.82,1.6);
      dome(2.88,.99,.73,.4);
    } else {
      for(let j=0;j<3;j++) hall(2.92,.06,-.75+1.03*j,1.32,.46+random()*.31,.89,white);
    }
  } else {
    box(0,.045,.15,6.28,.07,4.43,concrete);
    // Expansion joints, access drive and edge stripes.
    for(let j=0;j<13;j++) box(-3+j*.5,.081,.15,.009,.001,4.4,0x646970);
    for(let j=0;j<9;j++) box(0,.0815,-1.85+j*.5,6.25,.001,.009,0x646970);
    box(-.79,.089,1.84,5.65,.03,.52,dark);
    for(const side of [-1,1]) box(-.79,.106,1.84+side*.22,5.61,.005,.026,white);
    for(let i=0;i<6;i++) box(-2.93+i*.25,.086,1.32,.018,.005,.29,white);
    for(let j=0;j<8;j++) box(-3.18+j*.7,.11,1.84,.39,.015,.037,white);
    pad(1.58,.085,.08,1.49);
    const assembly=design==='assembly',bay=design==='highbay',claw=design==='clamshell';
    const h=assembly?3.12:bay?3.82:.89+random()*.92;
    hall(-1.85,.08,-1.05,2.03,h,1.81,bay?dark:trim);
    if (assembly||bay) {
      box(-1.85,h*.5,-.09,.95,h*.94,.1,bay?dark:silver);
      for(let i=0;i<7;i++) box(-1.85,h*.12+i*h*.12,-.03,.92,.04,.05,glass);
      if(id==='kennedy') {
        for(let i=0;i<7;i++) box(-1.85,2.03+i*.1,-.007,1.36,.1,.05,i%2?white:red);
        box(-2.23,2.53,.03,.61,.4,.06,0x19487d);
      }
    }
    hall(-2.41,.08,.76,1.42,.61,1.1);
    if (['kennedy','wallops','sriharikota','canaveral','kourou'].includes(id))
      waterTower(-3.55,.38,1.55+random());
    else if (['forest','alpine'].includes(terrain)) dome(-3.67,0,-.38,.47);
    else if (terrain==='desert'||terrain==='steppe') {
      for(let j=0;j<4;j++) box(-3.46,.31,-1.29+j*.55,.23,.52,.38,trim);
    } else mast(-3.49,0,-.47,1.42+random());
    if (['starbase','vandenberg','wenchang','hainan'].includes(id)) {
      hall(-.28,.045,-2.93,2.32,id==='starbase'?3.63:1.53,1.15,trim);
    } else if (random()>.38) {
      for(let i=0;i<3;i++) {
        const x=-1.44+1.2*i;
        box(x,.17,-2.92,.07,.31,.09,silver);
        part(new T.BoxGeometry(1.08,.09,.76).rotateX(.42),0x24426d,x,.36,-2.92);
      }
    }
    const th=3.17+random()*1.26;
    if (claw) {
      for(const s of [-1,1]) {
        for (const z of [-.6,.46]) {
          beam([1.58+s*1.24,.19,z],[1.58+s*.48,2.95,z],.17,0x3d8073);
          beam([1.58+s*.51,.19,z],[1.58+s*.48,2.95,z],.1,white);
        }
        box(1.58+s*.56,2.91,-.07,.58,.21,1.37,trim);
      }
      tower(.06,.08,-1.4,th,false,0x427970);
    } else {
      tower(.51,.19,-.81,bay?5.3:th,design==='tower'||bay,bay?dark:red);
      if(design==='twin') tower(2.68,.19,-.85,th*.79,false,trim);
      else mast(2.82,.1,1.47,th*.54);
    }
    for(let j=0;j<3;j++) {
      const x=-1.28+.54*j, height=.64+random()*.62;
      drum(x,.1+height/2,.73,.235,height,white);
      drum(x,.1+height*.71,.73,.24,.11,trim);
      drum(x,.15+height,.73,.235,.1,silver,.11);
    }
  }
  const geo=mergeGeometries(parts);
  if (!geo.attributes.position.array.every(Number.isFinite)) throw Error('Invalid vertices for '+id);
  // Give the installations a consistent architectural scale. Foundations
  // meet the terrain and offshore floats meet the waterline.
  const width = air ? 64 : sea ? 30 : 46;
  const vertical = air ? 13 : sea ? 12 : 29;
  const p=geo.attributes.position;
  for(let i=0;i<p.count;i++) {
    const y=p.getY(i);
    // Compress the stylized plinth thickness into curbs and slab heights.
    const slab = air ? .08 : .11;
    p.setY(i, sea ? Math.max(0,y) : y<.025 ? 0 : Math.max(0,y-slab)+Math.min(slab,y)*.13);
  }
  geo.scale(width,vertical,width);
  const mesh=new T.Mesh(geo,new T.MeshStandardMaterial({vertexColors:true,roughness:.78}));
  mesh.name=id;
  mesh.userData={name,type,description:'Illustrative architecture in meters. Approximate dimensions and layout.'};
  const data=await new GLTFExporter().parseAsync(mesh,{binary:true});
  return Buffer.from(data);
}

import {volumeAt,interpolatePlace,routeWindows} from './geography.mjs';

function subdivide(geometry){
  const {vertices,kind}=geometry,ring=kind==='area'||kind==='volume';
  const points=[];
  if(kind==='route'&&geometry.gaps?.length){
    let i=0;
    const at=t=>{
      while(i+2<vertices.length&&vertices[i+1][3]<=t)i++;
      const a=vertices[i],b=vertices[i+1],q=interpolatePlace(a,b,(t-a[3])/(b[3]-a[3]));
      return [q.longitude,q.latitude,q.heightKm,t];
    };
    for(const {start,end} of routeWindows(geometry,-Infinity,Infinity)){
      const segment=[at(start)];
      while(i+1<vertices.length&&vertices[i+1][3]<end)segment.push(vertices[++i]);
      segment.push(at(end));
      points.push(null);
      for(const p of subdivide({kind,vertices:segment}))points.push(p);
    }
    return points;
  }
  const step=Math.max(1,Math.ceil(vertices.length/3000));
  for(let i=0;i<vertices.length-1;i+=step){
    const a=vertices[i],b=vertices[Math.min(i+step,vertices.length-1)];
    const dx=b[0]-a[0]-360*Math.round((b[0]-a[0])/360);
    const count=Math.min(180,Math.max(1,Math.ceil(Math.max(Math.abs(dx),Math.abs(b[1]-a[1]))/.5)));
    for(let j=0;j<count;j++){
      const f=j/count;
      points.push(kind==='route'?interpolatePlace(a,b,f):{longitude:(a[0]+dx*f+540)%360-180,
        latitude:a[1]+(b[1]-a[1])*f,heightKm:(a[2]??0)*(1-f)+(b[2]??0)*f});
    }
  }
  const end=vertices.at(-1);
  points.push({longitude:end[0],latitude:end[1],heightKm:end[2]??0});
  if(ring){
    const line=subdivide({kind:'line',vertices:[end,vertices[0]]});
    points.push(...line.slice(1));
  }
  return points;
}
export function geographicLayer(host,rows,satellite){
  const features=rows.filter(r=>r.point?.geometry).map(r=>({row:r,points:subdivide(r.point.geometry)}));
  if(!features.length)return null;
  const canvas=document.createElement('canvas');canvas.style.cssText='position:absolute;inset:0;width:100%;height:100%;pointer-events:none';
  host.prepend(canvas);
  const c=canvas.getContext('2d');
  return (time,flat,world,scene)=>{
    const w=host.clientWidth,h=host.clientHeight,k=Math.min(2,devicePixelRatio);
    if(canvas.width!==Math.round(w*k)||canvas.height!==Math.round(h*k)){
      canvas.width=Math.round(w*k);canvas.height=Math.round(h*k);
    }
    c.setTransform(k,0,0,k,0,0);c.clearRect(0,0,w,h);
    if(!(w*h))return;
    const project=(p,height=p.heightKm)=>flat?world.project(p):height?
      scene.projectSatellite(satellite.geodeticToEcf({longitude:p.longitude*Math.PI/180,latitude:p.latitude*Math.PI/180,height})):
      scene.projectEarth(p);
    for(const {row,points} of features){
      const g=row.point.geometry;
      const bounds=g.kind==='volume'?volumeAt(g,time):null;
      if((g.kind==='volume'&&!bounds)||row.suppressed)continue;
      c.strokeStyle=row.marker.style.getPropertyValue('--ink');c.lineWidth=1.6;
      c.setLineDash(g.kind==='route'?[5,4]:[]);
      c.beginPath();
      for(const height of bounds&&!flat?bounds:[undefined]){
        let prev;
        for(const point of points){
          if(!point){prev=null;continue;}
          const p=project(point,height);
          if(p){
            if(prev&&(!flat||Math.abs(p.x-prev.x)<w/2))c.lineTo(p.x,p.y);
            else c.moveTo(p.x,p.y);
          }
          prev=p;
        }
      }
      if(bounds&&!flat)for(const [longitude,latitude] of g.vertices){
        const [a,b]=bounds.map(z=>project({longitude,latitude},z));
        if(a&&b){c.moveTo(a.x,a.y);c.lineTo(b.x,b.y);}
      }
      c.stroke();
    }
  };
}

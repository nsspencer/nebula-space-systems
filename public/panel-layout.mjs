// Panel preferences contain only placement and visibility. The original DOM
// nodes own input, selection and focus. No project files or jobs live here.
export const anchors=['top-left','top','top-right','left','center','right','bottom-left','bottom','bottom-right'];
export const panelActions=['show','hide','minimize','fold','restore','activate','expand','reduce','float','move','dock','reset'];
export const validRect=r=>Array.isArray(r)&&r.length===4&&r.every(Number.isFinite)&&r[0]>=0&&r[1]>=0&&r[2]>0&&r[3]>0&&
  r[0]+r[2]<=1+1e-9&&r[1]+r[3]<=1+1e-9;
const clamp=(n,lo,hi)=>Math.max(lo,Math.min(hi,n));
export function preference(input){
  const s={};
  if(input?.mode==='hidden'||input?.mode==='minimized')s.mode=input.mode;
  if(input?.expanded===true)s.expanded=true;
  if(anchors.includes(input?.side)||input?.side==='float')s.side=input.side;
  if(s.side==='float'&&validRect(input.rect))s.rect=[...input.rect];
  return s;
}
export function applyPanel(input,{action,side,rect},current){
  const s=preference(input);
  if(rect!==undefined&&!validRect(rect))throw Error('Use a rectangle inside the viewport, as fractions [left, top, width, height].');
  if(action==='reset')return {};
  if(action==='hide')return {...s,mode:'hidden'};
  if(action==='fold'||action==='minimize')return {...s,mode:'minimized'};
  if(action==='restore'&&!s.mode)delete s.expanded;
  delete s.mode;
  switch(action){
    case 'show':case 'activate':case 'restore':return s;
    case 'expand':return {...s,expanded:true};
    case 'reduce':delete s.expanded;return s;
    case 'dock':
      if(side==='fill')return {...s,expanded:true};
      if(side&&!anchors.includes(side))throw Error('Choose a visible edge, corner or center.');
      return {side:side??'right'};
    case 'move':case 'float':{
      if(action==='move'&&!rect)throw Error('Move a panel using rect [left, top, width, height].');
      const next=rect??s.rect??current;
      return {side:'float',...(validRect(next)&&{rect:[...next]})};
    }
    default:throw Error('Unknown panel action.');
  }
}

// Generate pixel bounds from relative positions, including after rotation or
// a resize. Keep the entire panel reachable even in a short, narrow window.
export function panelBox(state,def,viewport,natural={}){
  const {width:vw,height:vh}=viewport;
  const pad=Math.min(8,vw/10,vh/10);
  const W=vw-2*pad,H=vh-2*pad;
  const rect=state.side==='float'?state.rect:null;
  const fill=state.expanded&&def.large;
  const scale=state.expanded&&!fill?1.28:1;
  const w=fill?W:(rect?rect[2]*vw:(natural?.width||def.width||260))*scale;
  const h=fill?H:(rect?rect[3]*vh:(natural?.height||def.height||120))*scale;
  const width=clamp(w,Math.min(def.minWidth??54,W),W),height=clamp(h,Math.min(def.minHeight??38,H),H);
  const side=state.side??def.anchor??'center';
  const x=rect?rect[0]*vw:side.includes('left')?pad:side.includes('right')?vw-width-pad:(vw-width)/2;
  const y=rect?rect[1]*vh:side.includes('top')?pad:side.includes('bottom')?vh-height-pad:(vh-height)/2;
  return {left:clamp(x,pad,vw-width-pad),top:clamp(y,pad,vh-height-pad),width,height,scale};
}
export function fractions({left,top,width,height},{width:vw,height:vh}){
  const w=clamp(width/vw,.001,1),h=clamp(height/vh,.001,1);
  return [clamp(left/vw,0,1-w),clamp(top/vh,0,1-h),w,h];
}

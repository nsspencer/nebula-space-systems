// Optional WebGL 2 broad phase for midpoint coverage. The shader never decides
// that a contact exists. It proves that some samples are strictly below the
// horizon; every surviving ray is re-evaluated by the JS double-precision solver.
// Integer arithmetic avoids lost contacts on floating-point boundary cases.
const WIDTH=1024,MAX_RANGE=100000,MAX_SITE=10000,SCALE=4096;
const vertex=`#version 300 es
void main(){
  vec2 p=vec2(gl_VertexID==1?3.0:-1.0,gl_VertexID==2?3.0:-1.0);
  gl_Position=vec4(p,0,1);
}`;
const fragment=`#version 300 es
precision highp int;
precision highp float;
uniform highp isampler2D positions;
uniform highp isampler2D sites;
layout(location=0) out highp uvec4 result;
void main(){
  ivec2 cell=ivec2(gl_FragCoord.xy);
  ivec3 point=texelFetch(sites,ivec2(0,cell.y),0).xyz;
  ivec3 axis=texelFetch(sites,ivec2(1,cell.y),0).xyz;
  uvec4 bits=uvec4(0u);
  for(int lane=0;lane<4;lane++){
    int i=cell.x*128+lane*32;
    uint mask=0u;
    for(int j=0;j<32;j++){
      ivec3 delta=texelFetch(positions,ivec2((i+j)%1024,(i+j)/1024),0).xyz-point;
      ivec3 d=delta*axis;
      if(d.x+d.y+d.z>=-180000)mask|=1u<<uint(j);
    }
    bits[lane]=mask;
  }
  result=bits;
}`;
// For each axis, rounding the endpoints can change a delta by at most 1 km,
// and rounding the scaled normal changes it by <= 0.5. The total dot error
// is <= 3*(4096 + 110000/2) = 177288. The largest intermediate magnitude
// is <= 3*110000*4096 = 1,351,680,000, safely inside a signed 32-bit integer.
function put(a,i,x,y,z,scale,limit){
  if(![x,y,z].every(v=>Number.isFinite(v)&&Math.abs(v)<=limit))
    throw Error('Coordinates outside the GPU integer proof bounds');
  a[i]=Math.round(x*scale);a[i+1]=Math.round(y*scale);a[i+2]=Math.round(z*scale);
}
export function gpuFilter(budget){
  const gl=new OffscreenCanvas(1,1).getContext('webgl2',{antialias:false,depth:false,stencil:false});
  if(!gl)throw Error('Offscreen WebGL 2 unavailable');
  function check(ok,reason){if(!ok)throw Error(reason);}
  const cleanup=()=>gl.getExtension('WEBGL_lose_context')?.loseContext();
  try{
    const precision=gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER,gl.HIGH_INT);
    check(precision&&precision.rangeMax>=30,'High precision shader integers unavailable');
    const program=gl.createProgram();
    for(const [type,code] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
      const shader=gl.createShader(type);gl.shaderSource(shader,code);gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error('Integer coverage shader failed · '+gl.getShaderInfoLog(shader).slice(0,220));
      gl.attachShader(program,shader);gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    check(gl.getProgramParameter(program,gl.LINK_STATUS),'Integer coverage shader link failed');
    gl.useProgram(program);gl.disable(gl.DITHER);
    gl.uniform1i(gl.getUniformLocation(program,'positions'),0);
    gl.uniform1i(gl.getUniformLocation(program,'sites'),1);
    const limit=gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const frame=gl.createFramebuffer();gl.bindFramebuffer(gl.FRAMEBUFFER,frame);
    const textures=[0,1,2].map(i=>{
      gl.activeTexture(gl.TEXTURE0+i);
      const id=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D,id);
      for(const p of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,p,gl.NEAREST);
      return id;
    });
    function upload(i,w,h,data){
      gl.activeTexture(gl.TEXTURE0+i);
      gl.texImage2D(gl.TEXTURE_2D,0,i===2?gl.RGBA32UI:gl.RGBA32I,w,h,0,gl.RGBA_INTEGER,i===2?gl.UNSIGNED_INT:gl.INT,data);
    }
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,textures[2],0);
    let saved;
    function masks({states,stride,count},targets){
      const height=Math.ceil(count/WIDTH),width=Math.ceil(count/128),n=targets.length;
      check(Math.max(WIDTH,height,width,n)<=limit,'GPU texture size exceeded');
      check(32*(WIDTH*height+2*n+width*n)<=budget,'GPU scratch limit exceeded');
      if(states!==saved){
        const input=new Int32Array(4*WIDTH*height);
        for(let i=0,j=0;i<count;i++,j+=stride)put(input,i*4,states[j],states[j+1],states[j+2],1,MAX_RANGE);
        upload(0,WIDTH,height,input);saved=states;
      }
      const coords=new Int32Array(8*n);
      targets.forEach(({x,y,z,nx,ny,nz},i)=>{
        put(coords,i*8,x,y,z,1,MAX_SITE);put(coords,i*8+4,nx,ny,nz,SCALE,1);
      });
      upload(1,2,n,coords);
      upload(2,width,n,null);
      check(gl.checkFramebufferStatus(gl.FRAMEBUFFER)===gl.FRAMEBUFFER_COMPLETE,'GPU integer framebuffer unavailable');
      gl.viewport(0,0,width,n);gl.drawArrays(gl.TRIANGLES,0,3);
      const bits=new Uint32Array(4*width*n);
      gl.readPixels(0,0,width,n,gl.RGBA_INTEGER,gl.UNSIGNED_INT,bits);
      check(!gl.isContextLost()&&gl.getError()===gl.NO_ERROR,'GPU readback failed');
      return {bits,words:4*width};
    }
    // Reject drivers that silently return zeroed or reordered bit masks.
    const test={count:256,stride:3,states:Float64Array.from({length:256*3},(_,i)=>i%3?0:i%6?-7000:7000)};
    const sample=masks(test,[{x:6378,y:0,z:0,nx:1,ny:0,nz:0},{x:-6378,y:0,z:0,nx:-1,ny:0,nz:0}]);
    check(sample.bits.every((v,i)=>v===(i<8?0x55555555:0xaaaaaaaa)),'GPU self-test failed');
    return {masks,close:cleanup};
  }catch(e){cleanup();throw e;}
}

// Local HTTP on a home network can lack SubtleCrypto. Verify the reference set
// even there. A digest detects mismatched builds, not a compromised host.
export function localSha256(bytes){
  return incrementalSha256().update(bytes).digest();
}

// The bridge sends artifacts in byte ranges. Process completed 512-bit blocks
// directly from each input, retaining only a partial block between calls.
export function incrementalSha256(){
  const k=[
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
  ];
  const tail=new Uint8Array(64),last=new DataView(tail.buffer);
  let used=0,length=0,result;
  const h=new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
  const w=new Uint32Array(64),R=(x,n)=>(x>>>n)|(x<<(32-n));
  function block(view,b){
    for(let i=0;i<16;i++)w[i]=view.getUint32(b+i*4);
    for(let i=16;i<64;i++){
      const a=w[i-15],c=w[i-2];
      w[i]=w[i-16]+(R(a,7)^R(a,18)^(a>>>3))+w[i-7]+(R(c,17)^R(c,19)^(c>>>10));
    }
    let [A,B,C,D,E,F,G,H]=h;
    for(let i=0;i<64;i++){
      const x=H+(R(E,6)^R(E,11)^R(E,25))+((E&F)^(~E&G))+k[i]+w[i];
      const y=(R(A,2)^R(A,13)^R(A,22))+((A&B)^(B&C)^(C&A));
      H=G;G=F;F=E;E=(D+x)>>>0;D=C;C=B;B=A;A=(x+y)>>>0;
    }
    h[0]+=A;h[1]+=B;h[2]+=C;h[3]+=D;h[4]+=E;h[5]+=F;h[6]+=G;h[7]+=H;
  }
  function update(bytes){
    if(result)throw Error('SHA-256 digest already finalized.');
    if(!(bytes instanceof Uint8Array))bytes=Uint8Array.from(bytes);
    if(!Number.isSafeInteger(length+bytes.length))throw Error('Byte count exceeds exact integer precision.');
    length+=bytes.length;
    let offset=0;
    if(used){
      const size=Math.min(bytes.length,64-used);
      tail.set(bytes.subarray(0,size),used);
      used+=size;offset=size;
      if(used===64){block(last,0);used=0;}
    }
    if(offset+64<=bytes.length){
      const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
      for(;offset+64<=bytes.length;offset+=64)block(view,offset);
    }
    if(offset<bytes.length){
      tail.set(bytes.subarray(offset));
      used=bytes.length-offset;
    }
    return api;
  }
  function digest(){
    if(result)return result;
    tail[used++]=128;
    tail.fill(0,used);
    if(used>56){block(last,0);tail.fill(0);}
    last.setUint32(56,Math.floor(length/0x20000000));
    last.setUint32(60,(length%0x20000000)*8);
    block(last,0);
    return result=Array.from(h,n=>n.toString(16).padStart(8,'0')).join('');
  }
  const api={update,digest};
  return api;
}

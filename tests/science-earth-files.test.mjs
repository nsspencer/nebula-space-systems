import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {encodeEarthFile,decodeEarthFile} from '../public/science-earth-files.mjs';
import {freezeDataset,scriptDataset} from '../public/science-data.mjs';
import {exchangeTask} from '../public/science-codecs.mjs';

const grid={version:1,name:'Wind – Antarctic',kind:'grid',shape:[2,2],
  axes:[{id:'lat',values:[-85,-80],unit:'deg'},{id:'lon',values:[35,50],unit:'deg'}],
  columns:[{id:'speed',type:'number',unit:'m/s',frame:'ITRF'},{id:'good',type:'boolean',unit:'1'}],
  rows:[[0,false],[2,true],[4,false],[null,null]],
  quality:[{},{},{speed:'excluded'},{speed:'missing',good:'excluded'}]};
const series={version:1,name:'Clock',kind:'series',shape:[2],time:'stamp',epoch:0,
  columns:[{id:'stamp',type:'time',unit:'ms'},{id:'pressure',type:'number',unit:'Pa'}],
  rows:[[0,0],[1591200100500.25,100]],quality:[{},{}]};
const scalar={version:1,name:'Single',kind:'scalar',shape:[],columns:[{id:'one',type:'number',unit:'1'}],
  rows:[[8]],quality:[{}]};

for(const fmt of ['netcdf','hdf5']){
  test(fmt+' worker exchange redacts hidden data while preserving mask identities and opt-in axes',async()=>{
    const file=await freezeDataset(grid);
    const options={maxBytes:1024*1024,includeAxes:true};
    const {blob}=await exchangeTask({file,format:fmt,options});
    const {file:decoded}=await exchangeTask({blob,format:fmt,options});
    const visible=await scriptDataset(decoded,{includeAxes:true,maxAxisBytes:4096});
    assert.deepEqual(visible.axes,grid.axes.map(axis=>({...axis,type:'number'})));
    assert.deepEqual(visible.rows,[[0,false],[2,true],[null,false],[null,null]]);
    assert.equal(visible.quality[2].speed,'excluded');
    assert.equal(visible.quality[3].speed,'missing');
  });
  test(fmt+' preserves typed masks, valid zero, UTC, row-major dimensions and scalar rank',async()=>{
    for(const data of [grid,series,scalar]){
      const encoded=await encodeEarthFile(fmt,data);
      assert.ok(encoded instanceof Uint8Array);
      const restored=await decodeEarthFile(fmt,encoded);
      assert.deepEqual(restored,data);
      const snapshot=await freezeDataset(restored);
      assert.equal(snapshot.total,data.rows.length);
      assert.deepEqual(snapshot.shape,data.shape);
    }
    const file=await encodeEarthFile(fmt,grid);
    const projected=await decodeEarthFile(fmt,file,{variable:'speed'});
    assert.deepEqual(projected.columns,[grid.columns[0]]);
    assert.deepEqual(projected.rows,[[0],[2],[4],[null]]);
    assert.deepEqual(projected.quality,[{},{},{speed:'excluded'},{speed:'missing'}]);
    const noClock=await decodeEarthFile(fmt,await encodeEarthFile(fmt,series),{variable:'pressure'});
    assert.ok(!Object.hasOwn(noClock,'time'));
  });

  test(fmt+' rejects ambiguous types, invalid masks, paths, cancellation, truncation and size overruns',async()=>{
    const file=await encodeEarthFile(fmt,grid);
    for(const variable of ['../file','/speed','x\\y','constructor','absent']){
      await assert.rejects(decodeEarthFile(fmt,file,{variable}),/variable/);
    }
    for(const data of [{...grid,shape:[2,4]},{...grid,quality:[{}, {}, {}, {speed:'valid'}]},
      {...grid,columns:[{id:'constructor',type:'number'}]},{...grid,columns:[{id:'foo',type:'text'}]},
      {...series,quality:[{stamp:'missing'},{}]},{...scalar,rows:[[Infinity]]}]){
      await assert.rejects(encodeEarthFile(fmt,data),{code:'INVALID_FILE'});
    }
    const signal=AbortSignal.abort();
    await assert.rejects(decodeEarthFile(fmt,file,{signal}),{name:'AbortError'});
    await assert.rejects(encodeEarthFile(fmt,grid,{signal}),{name:'AbortError'});
    await assert.rejects(encodeEarthFile(fmt,grid,{maxBytes:512}),{code:'DATASET_BUDGET'});
    await assert.rejects(decodeEarthFile(fmt,file,{maxBytes:file.length}),{code:'DATASET_BUDGET'});
    await assert.rejects(decodeEarthFile(fmt,file.slice(0,24)),{code:'INVALID_FILE'});
    await assert.rejects(decodeEarthFile(fmt,new Uint8Array(12)),{code:'INVALID_FILE'});
    assert.deepEqual(await decodeEarthFile(fmt,file),grid);
  });
}

const prelude=String.raw`import io,sys
sys.path.insert(0,'.orbital-cache/radiation/py')
try:
    import numpy as np
    import h5py
    from scipy.io import netcdf_file
except ImportError:
    sys.exit(88)
`;
function python(t,code,input){
  const run=spawnSync('python',['-B','-c',prelude+code],{input,maxBuffer:512*1024,
    env:{...process.env,MKL_NUM_THREADS:'1',OPENBLAS_NUM_THREADS:'1',OMP_NUM_THREADS:'1'}});
  if(run.error?.code==='ENOENT'||run.status===88){t.skip('Optional Python h5py/SciPy cross-check unavailable');return}
  assert.equal(run.status,0,String(run.stderr));
  return run.stdout;
}

test('h5py and SciPy independently read Nebula arrays, coordinates, masks and metadata',async t=>{
  const h5=await encodeEarthFile('hdf5',grid),nc=await encodeEarthFile('netcdf',grid);
  python(t,String.raw`
b=sys.stdin.buffer.read()
split=int.from_bytes(b[:4],'big')+4
with h5py.File(io.BytesIO(b[4:split]),'r') as f:
    x=f["speed"]
    assert x.shape==(2,2) and x.attrs['units']=='m/s' and x.attrs['frame']=='ITRF'
    assert x[0,0]==0 and x[1,0]==4 and np.isnan(x[1,1])
    assert f["nebula_q_0"][:].tolist()==[[0,0],[2,1]]
    assert f["lat"][:].tolist()==[-85,-80]
with netcdf_file(io.BytesIO(b[split:]),'r',mmap=False) as f:
    x=f.variables['speed']
    assert x.dimensions==('lat','lon') and x.units==b'm/s' and x.frame==b'ITRF'
    assert f.variables['lat'][:].tolist()==[-85,-80]
    assert x[0,0]==0 and x[1,0]==4 and np.isnan(x[1,1])
    assert f.variables['nebula_q_0'][:].tolist()==[[0,0],[2,1]]
`,Buffer.concat([Buffer.from([0,0,h5.length>>8,h5.length&255]),h5,nc]));
});

test('h5py compressed integer arrays and SciPy CDF-1/CDF-2 packed coordinates decode independently',async t=>{
  const files=python(t,String.raw`
def emit(buf):
    data=buf.getvalue()
    sys.stdout.buffer.write(len(data).to_bytes(4,'big')+data)
buf=io.BytesIO()
with h5py.File(buf,'w') as f:
    x=f.create_dataset('wind',data=np.array([[0,4],[-32768,12]],dtype='i2'),compression='gzip')
    x.attrs['units']='m/s'
    x.attrs['_FillValue']=np.int16(-32768)
    x.attrs['scale_factor']=0.25
    x.attrs['add_offset']=1.
emit(buf)
for version in (1,2):
    buf=io.BytesIO()
    with netcdf_file(buf,'w',version=version) as f:
        f.createDimension('lat',2)
        f.createDimension('lon',2)
        x=f.createVariable('wind','h',('lat','lon'))
        x.units='m/s'
        x.scale_factor=np.float64(.25)
        x.add_offset=np.float64(1)
        x._FillValue=np.int16(-32768)
        x[:]=[[0,4],[-32768,12]]
        a=f.createVariable('lat','f',('lat',))
        a[:]=[30,40]
        a.units='degrees_north'
        f.flush()
        emit(buf)
`);
  if(!files)return;
  let p=0;
  for(const format of ['hdf5','netcdf','netcdf']){
    const n=files.readUInt32BE(p);p+=4;
    const d=await decodeEarthFile(format,files.subarray(p,p+n));p+=n;
    assert.deepEqual(d.rows,[[1],[2],[null],[4]]);
    assert.deepEqual(d.shape,[2,2]);
    assert.deepEqual(d.quality,[{},{},{wind:'missing'},{}]);
    assert.equal(d.columns[0].unit,'m/s');
    if(format==='netcdf')assert.deepEqual(d.axes,[{id:'lat',values:[30,40],unit:'deg'},'lon']);
  }
});

test('CF temporal and geodetic coordinates become typed Studio map axes',async t=>{
  const b=python(t,String.raw`
buf=io.BytesIO()
with netcdf_file(buf,'w') as f:
    for name,units,values in [('time','hours since 2025-11-15 00:00:00 UTC',[0.,1.5]),('lat','degrees_north',[-45.,45.]),('lon','degrees_east',[0.,180.])]:
        f.createDimension(name,2)
        a=f.createVariable(name,'d',(name,))
        a.units=units
        a[:]=values
    wind=f.createVariable('wind','d',('time','lat','lon'))
    wind.units='m/s'
    wind[:]=np.arange(8.).reshape((2,2,2))
    f.flush()
    sys.stdout.buffer.write(buf.getvalue())
`);
  if(!b)return;
  const d=await decodeEarthFile('netcdf',b);
  assert.deepEqual(d.shape,[2,2,2]);
  const base=Date.UTC(2025,10,15);
  assert.deepEqual(d.axes,[{id:'time',unit:'ms',type:'time',values:[base,base+5400000]},
    {id:'lat',unit:'deg',values:[-45,45]},{id:'lon',unit:'deg',values:[0,180]}]);
  assert.deepEqual((await freezeDataset(d)).axes,d.axes);
});

test('HDF5 blocks links, virtual sources, external storage and oversized expanded arrays',async t=>{
  const files=python(t,String.raw`
for option in ["link","virtual","external","huge","int64"]:
    buf=io.BytesIO()
    with h5py.File(buf,'w') as f:
        if option=="link":
            f["wind"]=h5py.ExternalLink("unopened.h5","/wind")
        elif option=="virtual":
            m=h5py.VirtualLayout(shape=(1,),dtype='f8')
            m[:]=h5py.VirtualSource('unopened.h5','wind',shape=(1,))
            f.create_virtual_dataset("wind",m)
        elif option=="external":
            f.create_dataset("wind",shape=(2,),dtype='f8',external=[("unopened.bin",0,16)])
        elif option=="huge":
            f.create_dataset("wind",shape=(1_000_000,),dtype='f8',chunks=(16,))
        else:
            f.create_dataset("wind",data=[2**61],dtype='i8')
    b=buf.getvalue()
    sys.stdout.buffer.write(len(b).to_bytes(4,'big')+b)
`);
  if(!files)return;
  let p=0;
  for(const reason of [/links/,/Virtual/,/External/,/projected/,/exact/]){
    const n=files.readUInt32BE(p);p+=4;
    await assert.rejects(decodeEarthFile('hdf5',files.subarray(p,p+n),{maxBytes:1024*1024}),reason);p+=n;
  }
  assert.deepEqual(await decodeEarthFile('hdf5',await encodeEarthFile('hdf5',grid)),grid);
});

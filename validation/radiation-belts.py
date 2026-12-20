"""Build the trapped-belt lookup data and sample SpacePy IRBEM as an independent reference.

Use SpacePy 0.8.0 and numpy. The time argument is immaterial to these static
internal fields when flying geodetic points. Fixed dates avoid user-specific
ephemerides. Reference calls use the geodetic trajectory API, distinct from
the make_lstar1 and get_ae8_ap8_flux routines used to generate the grids.
https://prbem.github.io/IRBEM/api/radiation_models.html
https://github.com/PRBEM/IRBEM/blob/b334492/source/AE8_AP8.f
"""
import ctypes as ct
from pathlib import Path
import os
import time
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / '.orbital-cache/radiation'
CACHE.mkdir(parents=True, exist_ok=True)
os.environ.setdefault('SPACEPY', str(CACHE))
from spacepy.irbempy import irbemlib as lib

NT = lib.get_ae8_ap8_flux.argtypes[5]._type_._length_
NE = 64
electronMeV = np.geomspace(.05, 7., NE)
protonMeV = np.geomspace(.1, 300., NE)
MODELS = {'min':(1,3), 'max':(2,4), 'worst':(2,3)}

def native(func, *args):
    # SpacePy exposes fixed-size Fortran arrays. Pass contiguous buffers in
    # the declared order, with the fast index last in the NumPy layout.
    assert len(args)==len(func.argtypes)
    func(*(v.ctypes.data_as(t) if isinstance(v,np.ndarray) else ct.c_int32(v)
           for t,v in zip(func.argtypes,args)))

def pad(values):
    a = np.zeros(NT)
    a[:len(values)] = values
    return a

def coordinates(lat,lon,alt):
    return [np.full(NT,2020,np.int32), np.ones(NT,np.int32), np.zeros(NT),
            pad(alt),pad(lat),pad(lon)]

def field(lat,lon,alt,internal):
    n = len(lat)
    if n>NT:
        return np.concatenate([field(lat[i:i+NT],lon[i:i+NT],alt[i:i+NT],internal)
                               for i in range(0,n,NT)], axis=1)
    out = np.empty((6,NT))
    # k_ext 0, Jensen & Cain (2) or GSFC 12/66 extended to 1970 (3).
    params = np.array([0,0,3,0,internal],dtype=np.int32)
    native(lib.make_lstar1,n,0,params,0,*coordinates(lat,lon,alt),np.zeros((NT,25)),*out)
    return np.abs(out[[0,2],:n])

def spectra(model, *positions, direct=False):
    n = len(positions[0])
    if n>NT:
        return np.concatenate([spectra(model,*(v[i:i+NT] for v in positions),direct=direct)
                               for i in range(0,n,NT)])
    out = np.empty((n,NE))
    energies = electronMeV if model<3 else protonMeV
    args = coordinates(*positions) if direct else list(map(pad,positions))
    flux = np.empty((25,NT))
    e = np.zeros((25,2))
    for start in range(0,NE,25):
        k = min(25,NE-start)
        e[:k,0] = energies[start:start+k]
        if direct:
            native(lib.fly_in_nasa_aeap1,n,0,model,1,k,e,*args,flux)
        else:
            native(lib.get_ae8_ap8_flux,n,model,1,k,e,*args,flux)
        out[:,start:start+k] = flux[:k,:n].T
    # IRBEM uses -1e31 outside the table and differentiation of empirical
    # integral spectra can produce negative slopes. Keep physical values only.
    out[~np.isfinite(out) | (out<0)] = 0.
    return out

def fly(lat,lon,alt,solar='min'):
    """Omnidirectional differential flux, particles/(cm^2 s MeV), shape (n,64)."""
    assert len(lat)==len(lon)==len(alt)
    return {particle:spectra(model,lat,lon,alt,direct=True)
            for particle,model in zip(('electron','proton'),MODELS[solar])}

def check():
    rng = np.random.default_rng(24)
    n = 500
    points = rng.uniform(-55,55,n),rng.uniform(-180,180,n),np.geomspace(300,40000,n)
    for model in range(1,5):
        start = time.perf_counter()
        l,b = field(*points,3 if model==4 else 2)
        d = time.perf_counter()-start
        flux = spectra(model,b*l**3/31165.3,l)
        t = time.perf_counter()-start-d
        ref = spectra(model,*points,direct=True)
        print(model,'times',d,t,time.perf_counter()-start-d-t,'differences',
              np.abs(flux-ref).sum()/ref.sum(),np.max(np.abs(flux-ref)),np.sum(flux!=ref),
              'samples',l[:2],b[:2],flush=True)

# Inverse-radius axis. Factoring out the leading dipole dependence makes
# inverse L and local field smooth with altitude, even in low orbits.
DEG = 2.5
X = np.arange(2,33)/32.
EARTH = 6371.2

def field_layer(job):
    model,x = job
    ya = np.clip(np.arange(-90,90+DEG,DEG),-89.999,89.999)
    xa = np.arange(-180,180,DEG)
    lat,lon = np.meshgrid(ya,xa,indexing='ij')
    l,b = field(lat.ravel(),lon.ravel(),np.full(lat.size,EARTH*(1/x-1)),model)
    # Very distant field lines may be open or untraceable. Inverse L goes
    # to zero at open lines; replace B only there by a polar dipole scale.
    l[l>1.e10] = np.inf
    b[b>1.e10] = 62000*x**3
    return np.stack((1/(x*l), b/x**3),axis=-1).reshape((*lat.shape,2))

def grids():
    import multiprocessing as mp
    jobs = [(m,x) for m in (2,3) for x in X]
    start = time.perf_counter()
    with mp.Pool(min(8,os.cpu_count() or 1)) as pool:
        a = []
        for i,sl in enumerate(pool.imap(field_layer,jobs)):
            a.append(sl)
            if i%8==7: print('Layers',i+1,'s',time.perf_counter()-start,flush=True)
    a=np.stack(a).reshape((2,len(X),*a[0].shape))
    print('field ranges',a.min((0,1,2,3)),a.max((0,1,2,3)),flush=True)
    np.save(CACHE/'field.npy',a)

# Original NSSDC PT-11B coefficients via the BSD Radbelt mirror. The license
# accompanying these data is reproduced in public/radiation-belts.mjs.
HASHES = {
    'ae8min':'4cea68a560a98e3efab4ec3b02a78a026c077453f179606a9a598698cfa34734',
    'ae8max':'73cf3ad873c8adea48c27eb7628621a03937d9f6c17b55805d32692e636815e8',
    'ap8min':'e381b3aaa88a120e6ee9e8cc0645d0205ca947924d2bf32e86a105044749ebf8',
    'ap8max':'e21fced8e9c2e97d6bf4824173bed1af803b9f52ca261c49106b0c58e609a7de'
}

def coefficients(name):
    import hashlib
    from urllib.request import urlopen
    path = CACHE/(name+'.asc')
    if not path.exists():
        url = 'https://raw.githubusercontent.com/jacobwilliams/radbelt/master/data/aep8/'
        path.write_bytes(urlopen(url+path.name,timeout=45).read())
    if hashlib.sha256(path.read_bytes()).hexdigest()!=HASHES[name]:
        raise RuntimeError('Unexpected source revision '+name)
    table = np.array([int(row[i:i+6]) for row in path.read_text().splitlines()
                      for i in range(1,len(row),6) if row[i:i+6].strip()],dtype='<u4')
    assert len(table)==8+table[7]
    return table

def pack():
    grid = np.load(CACHE/'field.npy')
    # Preserve ~2e-5 in inverse L/r, ~1 nT in field strength at sea level.
    quant = np.round((grid-[0,16000])*[56000,1.2])
    assert quant.min()>=0 and quant.max()<65536
    content = np.array([0x52414431,*grid.shape[1:4]],dtype='<u4').tobytes()
    content += quant.astype('<u2').tobytes()
    for name in HASHES:
        content += coefficients(name).tobytes()
    import hashlib
    if hashlib.sha256(content).hexdigest()!='ed81d2aee8956d0d4455bb00ee0b1db25c3a99731e47cb8bebb456d9f82736bf':
        (CACHE/'radiation-maps-candidate.bin').write_bytes(content)
        raise RuntimeError('Mismatched generated grid. Inspect the candidate, then validate before publishing.')
    (ROOT/'public/radiation-maps.bin').write_bytes(content)
    print('Wrote',len(content),'bytes')

def benchmark_case(n):
    import json
    pts = np.asarray(json.loads((CACHE/'belt-points.json').read_text())[n]).T
    responses = []
    for solar in ('min','max'):
        direct = fly(*pts,solar)
        responses.extend(direct.values())
    response = np.stack(responses)
    response.astype('<f8').tofile(CACHE/('belt-response-%d.bin'%n))
    return response.mean(axis=1).tolist()

def reference():
    import json, subprocess, multiprocessing as mp
    subprocess.run(['node','validation/radiation-belts.mjs','--points'],cwd=ROOT,check=True)
    nt = len(json.loads((CACHE/'belt-points.json').read_text()))
    with mp.Pool(min(nt,os.cpu_count() or 1)) as pool:
        cases = pool.map(benchmark_case,range(nt))
    ref = {'source':'SpacePy 0.8.0 · IRBEM fly_in_nasa_aeap1 · differential flux · 1440 geodetic midpoints/day',
           'order':['AE8MIN','AP8MIN','AE8MAX','AP8MAX'],'mean':cases}
    (ROOT/'validation/radiation-belts-reference.json').write_text(json.dumps(ref,indent=1),encoding='utf8')
    print('Wrote geodetic reference results for',nt,'orbits')

if __name__=='__main__':
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check',action='store_true',help='Compare native two-step and direct trajectory APIs')
    parser.add_argument('--fields',action='store_true',help='Recompute static magnetic-coordinate grids')
    parser.add_argument('--pack',action='store_true',help='Check external coefficients and write binary data')
    parser.add_argument('--reference',action='store_true',help='Regenerate seven direct IRBEM tracks')
    args = parser.parse_args()
    if args.check:
        check()
    if args.fields:
        grids()
    if args.pack:
        pack()
    if args.reference:
        reference()
    if not any(vars(args).values()):
        parser.print_help()

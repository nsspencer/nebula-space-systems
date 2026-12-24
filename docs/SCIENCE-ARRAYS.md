# Offline array interchange

Use NPZ for sharing typed scientific results with NumPy, MAT for MATLAB, and NPY for a single plain tensor. All conversions run locally with bundled JavaScript. A Python interpreter is needed only to reproduce the external comparisons.

| Format | Reads | Writes |
| --- | --- | --- |
| NPY | Versions 1–3, C or Fortran storage, either endianness, dense real floats of 16/32/64 bits, signed and unsigned integers of 8/16/32/64 bits within JavaScript's safe integer range, Booleans | Version 1, C order, little-endian float64 or an unmasked Boolean tensor |
| NPZ | Flat ZIP32 containing supported NPY files, stored or DEFLATE compressed | Stored NPY tensors including the two companions below |
| MAT | Level 5 including compressed MATLAB 7–7.2 data, real dense integers, logical, single and double precision | Uncompressed Level 5 real double or logical tensors with column-major storage and two companions |

Select numerical, Boolean or UTC time columns. Choose a tabular format for text. This reader never unpickles Python objects or instantiates MATLAB classes. Convert structured, sparse, complex, character, object and cell arrays before import. For MATLAB 7.3, use HDF5-compatible tooling. Archives must contain supported array types, including unselected members. External archives with multiple variables require a variable name.

## Dimensions and metadata

The last dimension indexes columns when several fields are selected. For example a 2 × 3 grid with two measurements has wire shape (2, 3, 2). Single-column data retain the original dimensions. MATLAB uses a 1 × 1 matrix for a scalar and a column vector for a one-dimensional signal. Studio converts element order when crossing between row-major and column-major data.

An external tensor without Studio metadata becomes a single field identified by the variable name, with scalar, vector, matrix or array kind according to its rank. NPY's default field ID is `data`. Units default to dimensionless. A NaN becomes missing. Infinities are rejected. Plain NPY cannot distinguish missing from excluded, preserve a column schema or store axis metadata. It represents time as UTC Unix milliseconds. Mixed Boolean fields use 0 and 1.

NPZ and MAT archives from Studio contain three variables.

- `data` or the chosen variable name contains the values.
- `nebula_quality` is a uint8 tensor of matching dimensions, with 0 for valid, 1 for missing and 2 for excluded. Masked numerical readings are replaced with NaN and masked logical readings with false.
- `nebula_schema` is a uint8 vector containing UTF-8 JSON, identified by `nebula.arrays.v1`. It stores the primary variable name and a descriptor for the original shape, data kind, field IDs and types, units, coordinate frames, clock, epoch and supplied axes. This codec assumes the caller has approved all supplied coordinates. Review the selection before exporting a file to another analyst.

For example, read a Studio NPZ in a separate NumPy session.

```python
import json
import numpy as np

with np.load("samples.npz", allow_pickle=False) as bundle:
    schema = json.loads(bundle["nebula_schema"].tobytes())
    values = bundle[schema["variable"]]
    usable = bundle["nebula_quality"] == 0
```

## Browser interface and checks

`encodeArrays(format, data, options)` returns a promise for a Uint8Array. `decodeArrays(format, bytes, options)` returns a version 1 inline scientific dataset. Supported formats are `npy`, `npz`, `mat`. The options accept an abort signal, `variable` and a `maxBytes` working allowance with a standalone default of 64 MiB. The estimate includes input, expansion, decoded rows and metadata. Compressed data are inflated in bounded chunks. NPZ members undergo CRC32 checks, and compressed MAT elements undergo zlib checksum checks. Data file checksums cannot establish provenance.

Run `node --max-old-space-size=148 --test --test-concurrency=1 tests/science-arrays.test.mjs`. The independent fixtures use NumPy 2.4.0 and SciPy 1.18.1. Reproduce them in memory with this script. MAT headers may carry different creation times.

```python
import scipy.io as io,numpy as np,scipy,base64,json
from io import BytesIO
fixtures={}
def dump(key,fn,*args,**kwargs):
    stream=BytesIO()
    fn(stream,*args,**kwargs)
    fixtures[key]=base64.b64encode(stream.getvalue()).decode()
a=np.asfortranarray(np.arange(6).reshape(2,3).astype('>i2'))
b=np.array([[0,1,2],[3,np.nan,5]],dtype='<f4')
dump('npy',np.save,a)
dump('half',np.save,np.array([1.5,-2.,2**-20],dtype='f2'))
dump('bigint',np.save,np.array([2**62],dtype='i8'))
dump('npz',np.savez_compressed,alpha=a,beta=b)
dump('plain',np.savez,x=b)
dump('mat',io.savemat,{'a':a,'b':b},do_compression=True)
dump('small',io.savemat,{'ok':np.array([[True,False]],dtype=bool)})
print(json.dumps([np.__version__,scipy.__version__,fixtures]))
```

The writer check used a 2 × 2 grid with four pairs of time and measurement, the second measurement excluded. NumPy loaded both generated NPY and NPZ with `allow_pickle=False`. SciPy loaded MAT via `scipy.io.loadmat`. All three primary arrays matched `np.array([0,5,10,np.nan,20,7,30,8]).reshape(2,2,2)`. Both NPZ and MAT also returned an exclusion code of 2 at that measurement and the expected time column and unit in the UTF-8 descriptor.

The implementation follows the [NumPy NPY format](https://numpy.org/doc/stable/reference/generated/numpy.lib.format.html), [NumPy archive conventions](https://numpy.org/doc/stable/reference/generated/numpy.savez.html), [MathWorks MAT-file format](https://de.mathworks.com/help/pdf_doc/matlab/matfile_format.pdf) and [SciPy's MAT writer options](https://docs.scipy.org/doc/scipy/reference/generated/scipy.io.savemat.html).

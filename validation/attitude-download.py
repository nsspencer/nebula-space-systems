"""Read paired GUI downloads using Orekit, independently of the app parser."""
import csv
import json
import math
import sys
from pathlib import Path
root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root / '.orbital-cache' / 'orekit'))
import orekit_jpype
orekit_jpype.initVM()
from orekit_jpype.pyhelpers import setup_orekit_data
setup_orekit_data(str(root / '.orbital-cache' / 'orekit-data.zip'), False)
from org.orekit.files.ccsds.ndm import ParserBuilder
from org.orekit.data import DataSource
from org.orekit.time import AbsoluteDate, TimeScalesFactory
from java.io import File
from org.hipparchus.geometry.euclidean.threed import Vector3D, Rotation
folder = root / 'output' / 'Attitude-program' / 'attitude-program'
src = DataSource(File(str(folder / 'estimate.aem')))
arc = ParserBuilder().buildAemParser().parseMessage(src).getSegments().get(0)
samples = arc.getAngularCoordinates()
with (folder/'estimate.csv').open() as file:
    rows = list(csv.reader(file))[1:]
assert samples.size() == len(rows) > 1
angle, clock = 0., 0.
for sample, (utc, *q) in zip(samples, rows):
    epoch = AbsoluteDate(utc, TimeScalesFactory.getUTC())
    clock = max(clock, abs(sample.getDate().durationFrom(epoch)))
    x, y, z, w = map(float, q)
    expected = Rotation(w, x, y, z, True)
    angle = max(angle, math.degrees(Rotation.distance(expected, sample.getRotation())))
result = dict(rows=len(rows), maxTimeSeconds=clock, maxAngleDegrees=angle)
print(result)
(folder/'orekit-check.json').write_text(json.dumps(result,indent=2)+'\n')
assert clock < 1.e-9 and angle < 1.e-9

"""Developer reference for Meridian's synthetic bench. No Studio runtime dependency.

Run python validation/engineering-signals-reference.py with NumPy and SciPy.
Inputs are the same simulated primitive observations, station states, carrier and
instrument uncertainties. The reference fit does not consume the source position.
"""
from base64 import b64decode
from io import BytesIO
import json
from pathlib import Path
from subprocess import run
import tarfile

import numpy as np
from scipy.optimize import least_squares
from scipy.stats import chi2


SOURCE = """
import {pntExample} from './public/pnt-example.mjs';
import {newEngineering,createMission,runMission} from './public/engineering-mission.mjs';
import {signalChoices,runSignalLab,signalArchive} from './public/engineering-signals.mjs';
import * as lib from 'satellite.js';
import {deepStrictEqual} from 'node:assert';
const p=pntExample(true),c=newEngineering(p);
const mission=runMission(p,c,lib);
const a=createMission(p,c,lib);
a.advance(573);
const b=createMission(p,c,lib,JSON.parse(JSON.stringify(a.checkpoint())));
while(b.advance(500)<1){}
const replay=b.finish();
deepStrictEqual(replay.metrics,mission.metrics);
deepStrictEqual(replay.lab,mission.lab);
const selected=mission.samples.find(row=>row.tS===mission.labEpochS);
if(!selected?.detected)throw Error('Expected a nominal calibration contact.');
const cases=[];
for(const epoch of [null,selected]){
  for(const estimator of signalChoices.estimator){
    c.signals.lab.estimator=estimator;
    const {measurements,estimate}=runSignalLab(c.signals,epoch,{compact:true});
    cases.push({epochS:epoch?.tS??null,estimator,measurements,estimate});
  }
}
console.log(JSON.stringify({cases,signalMHz:c.signals.receiver.signalMHz,
  archive:Buffer.from(signalArchive(mission.lab)).toString('base64'),
  samples:mission.lab.samples,sigmf:mission.lab.sigmf}));
"""


def reference(observations, estimator, hz):
    # Retain transmitter timing and carrier offsets as explicit fit parameters.
    # No measurement differencing or Schur elimination in this implementation.
    time = estimator == "Joint" or "TDOA" in estimator
    frequency = estimator == "Joint" or "FDOA" in estimator
    angle = estimator in ("Joint", "AOA")
    fields = np.flatnonzero([time, frequency, angle])
    n = len(observations)

    def column(key):
        return np.asarray([m[key] for m in observations])

    stations = np.stack([column("eastKm"), column("northKm"), column("heightKm")], axis=1) * 1000.0
    rates = np.stack([column("eastMps"), column("northMps"), np.zeros(n)], axis=1)
    readout = np.stack([column("toaNs"), column("foaHz"), np.radians(column("bearingDeg"))], axis=1)
    covariance = np.zeros((n, 3, 3))
    covariance[:, 0, 0] = column("timeSigmaNs") ** 2
    covariance[:, 1, 1] = column("frequencySigmaHz") ** 2
    covariance[:, 2, 2] = np.radians(column("bearingSigmaDeg")) ** 2
    covariance[:, 1, 0] = covariance[:, 0, 1] = column("timeFrequencyCovNsHz")
    factor = np.linalg.cholesky(covariance[:, fields][:, :, fields])

    def residual(state):
        displacement = np.array([state[0], state[1], 0.0]) - stations
        distance = np.linalg.norm(displacement, axis=1)
        closing = np.einsum("ij,ij->i", rates, displacement) / distance
        expected = np.stack([distance * 1e9 / 299792458.0, closing * hz / 299792458.0,
                             np.arctan2(displacement[:, 0], displacement[:, 1])], axis=1)
        if time:
            expected[:, 0] += state[2]
        if frequency:
            expected[:, 1] += state[-1]
        delta = expected - readout
        delta[:, 2] = np.angle(np.exp(1j * delta[:, 2]))
        return np.linalg.solve(factor, delta[:, fields, None]).ravel()

    def jacobian(state):
        # Explicit central differences in metres, nanoseconds and hertz.
        dx = np.diag([0.25, 0.25] + [1.0] * (int(time) + int(frequency)))
        return np.column_stack([(residual(state + step) - residual(state - step)) / (2 * step[i])
                                for i, step in enumerate(dx)])

    start = np.zeros(2 + int(time) + int(frequency))
    fit = least_squares(residual, start, jac=jacobian, x_scale="jac", method="trf",
                        ftol=1e-12, xtol=1e-12, gtol=1e-12)
    if not fit.success:
        raise RuntimeError(fit.message)
    _, s, vt = np.linalg.svd(fit.jac, full_matrices=False)
    covariance_xy = ((vt.T / (s * s)) @ vt)[:2, :2]
    radii = np.sqrt(np.linalg.eigvalsh(covariance_xy) * chi2.ppf(0.95, 2))
    return fit.x[:2], radii, np.dot(fit.fun, fit.fun)


def main():
    folder = Path(__file__).resolve().parents[1]
    raw = run(["node", "--input-type=module", "-e", SOURCE], cwd=folder,
              capture_output=True, check=False)
    if raw.returncode:
        raise RuntimeError(raw.stderr.decode())
    data = json.loads(raw.stdout)
    records = []
    for case in data["cases"]:
        fit, radii, cost = reference(case["measurements"], case["estimator"], data["signalMHz"] * 1e6)
        app = case["estimate"]
        if not app["resolved"]:
            raise AssertionError(app["reason"])
        diff = np.linalg.norm(fit - [app["eastM"], app["northM"]])
        axis = np.max(np.abs(radii - [app["minor95M"], app["major95M"]]))
        residual = abs(cost - app["chiSquare"])
        if not (diff < 0.01 and axis < 0.002 and residual < 1e-6):
            raise AssertionError((case["estimator"], diff, axis, residual))
        records.append(dict(epochS=case["epochS"], estimator=case["estimator"],
                            positionDifferenceM=diff, largestAxisDifferenceM=axis,
                            chiSquareDifference=residual))
    with tarfile.open(fileobj=BytesIO(b64decode(data["archive"]))) as archive:
        meta = json.load(archive.extractfile("meridian.sigmf-meta"))
        if meta != data["sigmf"] or meta["global"]["core:datatype"] != "cf32_le":
            raise AssertionError("Metadata mismatch")
        samples = np.frombuffer(archive.extractfile("meridian.sigmf-data").read(), "<c8")
        target = np.asarray([complex(s["i"], s["q"]) for s in data["samples"]], dtype="<c8")
        np.testing.assert_array_equal(samples, target)
    print(json.dumps(dict(fits=records, checkpointMatched=True, sigmfSamples=len(samples),
                          worstPositionM=max(r["positionDifferenceM"] for r in records),
                          worstAxisM=max(r["largestAxisDifferenceM"] for r in records)), indent=2))


if __name__ == "__main__":
    main()

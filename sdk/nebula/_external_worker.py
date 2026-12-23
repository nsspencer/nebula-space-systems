"""Child process for operator-approved local Python. Not a security sandbox."""
import contextlib
import hashlib
from importlib import metadata
import json
import math
import os
import random
import sys


def environment(packages):
    with open(sys.executable, "rb") as exe:
        digest = hashlib.sha256()
        for block in iter(lambda: exe.read(1024 * 128), b""):
            digest.update(block)
    versions = {}
    for name in packages:
        try:
            versions[name] = metadata.version(name)
        except metadata.PackageNotFoundError as exc:
            raise ValueError("Missing local package: " + name) from exc
    inventory = sorted((entry.name, entry.version) for entry in metadata.distributions() if entry.name and entry.version)
    return {"implementation": sys.implementation.name, "python": sys.version, "platform": sys.platform,
            "pythonSha256": digest.hexdigest(), "packages": versions,
            "installationSha256": hashlib.sha256(json.dumps(inventory).encode()).hexdigest()}


def column(dataset, key):
    import numpy as np
    index = next((i for i, field in enumerate(dataset["columns"]) if field["id"] == key), None)
    if index is None:
        raise KeyError(key)
    numeric = dataset["columns"][index].get("type", "number") in ("number", "time", "scalar")
    values = [row[index] if row[index] is not None else (np.nan if numeric else None) for row in dataset["rows"]]
    return np.asarray(values, dtype=float if numeric else object)


def normal(value, limit):
    if hasattr(value, "tolist"):
        if getattr(value, "size", 0) > limit // 2:
            raise ValueError("Result exceeds output budget")
        value = value.tolist()
    if isinstance(value, dict):
        if not all(isinstance(k, str) for k in value):
            raise ValueError("Output fields must be named")
        return {k: normal(v, limit) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [normal(v, limit) for v in value]
    if isinstance(value, float) and math.isnan(value):
        return None
    if isinstance(value, int) and abs(value) > 9007199254740991:
        raise ValueError("Integer exceeds the exact range of a Studio number")
    return value


def calculate(packet):
    runtime = environment(packet["packages"])
    if packet.get("mode") == "probe":
        return runtime
    if runtime != packet["environment"]:
        raise RuntimeError("The local Python environment changed after review")
    random.seed(packet["seed"])
    if "numpy" in packet["packages"]:
        import numpy as np
        np.random.seed(packet["seed"])
    namespace = {"__name__": "analysis", "column": column}
    exec(compile(packet["source"], "<reviewed-local-analysis>", "exec"), namespace)
    if not callable(namespace.get("analyze")):
        raise ValueError("Define analyze(inputs, parameters)")
    return normal(namespace["analyze"](packet["inputs"], packet["parameters"]), packet["limit"])


if __name__ == "__main__":
    try:
        message = json.load(sys.stdin)
        with open(os.devnull, "w") as sink, contextlib.redirect_stdout(sink), contextlib.redirect_stderr(sink):
            result = calculate(message)
        encoded = json.dumps({"result": result}, allow_nan=False, separators=(",", ":")).encode()
        if len(encoded) > message["limit"]:
            raise ValueError("Result exceeds output budget")
    except Exception as error:
        encoded = json.dumps({"error": type(error).__name__ + ": " + str(error)[:1000]}).encode()
    sys.stdout.buffer.write(encoded)

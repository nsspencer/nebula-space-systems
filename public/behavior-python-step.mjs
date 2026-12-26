// This adapter runs entirely inside the existing opaque-origin Python worker.
// One interpreter owns a complete ordered run, including all page boundaries.
// A user program can read the fixed packet it receives, never a Studio object.
export function controllerSource(source){
  return `import math as _math
_user = {"__name__": "controller"}
exec(compile(${JSON.stringify(source)}, "<controller>", "exec"), _user)
_step = _user.get("step")
if not callable(_step):
    raise TypeError("Define step(sample, memory)")

def _finite(v):
    x = float(v)
    if not _math.isfinite(x):
        raise ValueError("Expected a finite controller value")
    return x

def _triple(v):
    if len(v) != 3:
        raise ValueError("Expected three components")
    return [_finite(x) for x in v]

# Active, scalar-last quaternion. Body rates in rad/s, held body torque in N m.
def _advance(y, I, torque, dt):
    def slope(u):
        x, y, z, w, a, b, c = u
        return ((w*a+y*c-z*b)/2, (w*b+z*a-x*c)/2, (w*c+x*b-y*a)/2,
                -(x*a+y*b+z*c)/2, (torque[0]+(I[1]-I[2])*b*c)/I[0],
                (torque[1]+(I[2]-I[0])*c*a)/I[1], (torque[2]+(I[0]-I[1])*a*b)/I[2])
    def shift(k, h):
        return [a+h*b for a,b in zip(y,k)]
    a = slope(y)
    b = slope(shift(a, dt/2))
    c = slope(shift(b, dt/2))
    d = slope(shift(c, dt))
    z = [_finite(v) for v in shift([i+2*j+2*k+l for i,j,k,l in zip(a,b,c,d)], dt/6)]
    norm = _finite(_math.hypot(*z[:4]))
    if norm < 1e-14:
        raise ValueError("Invalid quaternion. Reduce the control tick.")
    return [v/norm for v in z[:4]] + z[4:]

def analyze(inputs, parameters):
    global _mode, _age, _seen, _memory, _plant, _index
    if inputs.get("start"):
        _mode, _age, _seen, _index = parameters["initial"], 0, False, 0
        _memory, _plant = parameters["memory"], parameters.get("plant")
        return {"ready": True}
    if _index != inputs["offset"]:
        raise ValueError("Out of sequence controller page")
    args = parameters
    dt = args["ms"]/1000
    states = args["states"]
    channels, directions = args["channels"], args["directions"]
    allowed = {"mode", "values", "directions"}
    if _plant:
        allowed.add("torque")
    rows = []
    for i in range(inputs["count"]):
        tick = _index
        _index += 1
        data = inputs["rows"][i] if args["aliases"] else []
        if None in data:
            rows.append(data.index(None))
            continue
        try:
            s = {"tick":tick, "t":tick*dt, "dt":dt, "utc_ms":args["start"]+tick*args["ms"],
                 "mode":states[_mode-1], "elapsed":_age*dt, "inputs":dict(zip(args["aliases"],data)),
                 "constants":args["constants"].copy()}
            if _plant:
                s.update(q=tuple(_plant[:4]), omega=tuple(_plant[4:]), inertia=tuple(args["inertia"]))
            result = _step(s, _memory)
            if not isinstance(result, dict) or result.keys() - allowed:
                raise TypeError("Return a dict using only mode, values, directions and (with a plant) torque")
            mode = states.index(result.get("mode", states[_mode-1])) + 1
            changed = mode != _mode
            if changed:
                _age = 0
            row = [mode, _age, int(changed or not _seen), mode if changed else 0]
            row.extend(_finite(_memory[k]) for k in args["registers"])
            values, axes = result.get("values", {}), result.get("directions", {})
            if set(values) != set(channels) or set(axes) != set(directions):
                raise ValueError("Return exactly the declared values and directions")
            row.extend(_finite(values[k]) for k in channels)
            for name in directions:
                row.extend(_triple(axes[name]))
            if _plant:
                row.extend(_plant)
                _plant = _advance(_plant, args["inertia"], _triple(result["torque"]), dt)
            rows.append(row)
            _mode, _age, _seen = mode, _age+1, True
        except Exception as error:
            raise ValueError(f"Controller tick {tick} (+{tick*dt:g} s): {error}") from error
    return {"samples": rows}
`;
}

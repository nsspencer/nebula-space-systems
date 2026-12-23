import { TRAIL_STEPS, skyMarkerColor, skyMarkerRadius } from './display.mjs';

// Each instance is a disc or a round-ended trail segment. Coordinates are
// chart-relative so both passes use the same transform as hit testing.
const vertex = `#version 300 es
  layout(location=0) in vec4 endpoints;
  layout(location=1) in vec4 tint;
  layout(location=2) in vec3 style;
  uniform vec2 viewport;
  uniform vec2 center;
  uniform float radius;
  out vec2 local;
  flat out float extent;
  flat out vec4 color;
  flat out vec3 brush;
  void main() {
    vec2 start = endpoints.xy * radius;
    vec2 delta = (endpoints.zw - endpoints.xy) * radius;
    extent = length(delta);
    vec2 axis = extent > 0.0001 ? delta / extent : vec2(1., 0.);
    float pad = max(style.x + 0.6, style.y);
    local = vec2((gl_VertexID & 1) == 0 ? -pad : extent + pad,
                 gl_VertexID < 2 ? -pad : pad);
    vec2 p = center + start + axis * local.x + vec2(-axis.y, axis.x) * local.y;
    gl_Position = vec4(p / viewport * vec2(2., -2.) + vec2(-1., 1.), 0., 1.);
    color = tint;
    brush = style;
  }`;

const fragment = `#version 300 es
  precision highp float;
  in vec2 local;
  flat in float extent;
  flat in vec4 color;
  flat in vec3 brush;
  uniform vec2 center;
  uniform float radius;
  out vec4 pixel;
  void main() {
    float distanceToMark = length(local - vec2(clamp(local.x, 0., extent), 0.));
    float alpha = color.a * clamp(brush.x + 0.5 - distanceToMark, 0., 1.);
    if (brush.y > 0.) {
      float t = min(distanceToMark / brush.y, 1.);
      float glow = t < 0.25 ? 1. - 2.48 * t : (1. - t) * (0.38 / 0.75);
      alpha += (1. - alpha) * brush.z * glow;
    }
    alpha *= clamp(radius + 0.5 - length(gl_FragCoord.xy - center), 0., 1.);
    pixel = vec4(color.rgb * alpha, alpha);
  }`;

const STRIDE = 11;

function instances(gl) {
  const vao = gl.createVertexArray(), buffer = gl.createBuffer();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  for (const [index, size, offset] of [[0, 4, 0], [1, 4, 4], [2, 3, 8]]) {
    gl.enableVertexAttribArray(index);
    gl.vertexAttribPointer(index, size, gl.FLOAT, false, STRIDE * 4, offset * 4);
    gl.vertexAttribDivisor(index, 1);
  }
  let data = new Float32Array(0);
  function prepare(count) {
    if (data.length < count * STRIDE) {
      data = new Float32Array(STRIDE * 2 ** Math.ceil(Math.log2(count)));
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW);
    }
    return data;
  }
  function draw(count) {
    if (!count) return;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, count * STRIDE);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
  }
  return { prepare, draw };
}

function write(data, k, x, y, endX, endY, color, alpha, width, glow = 0, opacity = 0) {
  data[k] = x;
  data[k + 1] = y;
  data[k + 2] = endX;
  data[k + 3] = endY;
  data[k + 4] = color[0] / 255;
  data[k + 5] = color[1] / 255;
  data[k + 6] = color[2] / 255;
  data[k + 7] = alpha;
  data[k + 8] = width;
  data[k + 9] = glow;
  data[k + 10] = opacity;
}

function setup(gl) {
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const viewport = gl.getUniformLocation(program, 'viewport');
  const center = gl.getUniformLocation(program, 'center');
  const radius = gl.getUniformLocation(program, 'radius');
  const marks = instances(gl), tails = instances(gl);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  // All strides share the same 18 age steps. Include half-steps for segment
  // midpoints and avoid per-frame hash lookups on floating point ages.
  const fades=new Float32Array(2*TRAIL_STEPS+1);
  let exponent;

  return (chart, frame, appearance) => {
    if(exponent!==(appearance.trailFade??1.7)){
      exponent=appearance.trailFade??1.7;
      for(let i=0;i<fades.length;i++)fades[i]=(1-i/(2*TRAIL_STEPS))**exponent;
    }
    const { width, height, pixelRatio, scale, r } = chart;
    const pixelScale = pixelRatio * scale;
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const x = width * pixelRatio / 2, y = height * pixelRatio / 2;
    gl.viewport(0, 0, w, h);
    gl.uniform2f(viewport, w, h);
    gl.uniform2f(center, x, y);
    gl.uniform1f(radius, r * pixelRatio);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!frame) return;

    let count = 0;
    for (const path of frame.paths) {
      if (!path.future) count += (path.coords ? path.coords.length / 3 : path.points.length) - 1;
    }
    const lines = tails.prepare(count);
    let offset = 0, focus;
    function append(trail) {
      const p = trail.target;
      const color = skyMarkerColor(p,appearance,trail.focus);
      const opacity = trail.focus ? .94 : p.old ? .28 : p.sunlit || appearance.color !== 'sunlight' ? .64 : .48;
      const thickness = trail.focus ? 1.65 : .92;
      const coords = trail.coords;
      // Direct recordings supply exact SGP4 arrays, live samples use flat triples.
      const length = coords ? coords.length / 3 : trail.points.length;
      for (let i = length - 1; i > 0; i--) {
        const a = coords || trail.points[i - 1], b = coords || trail.points[i];
        const first = coords ? (i - 1) * 3 : 0, last = coords ? i * 3 : 0;
        const fade = fades[Math.round((a[first + 2] + b[last + 2]) * TRAIL_STEPS)];
        write(lines, offset, a[first], a[first + 1], b[last], b[last + 1], color,
          opacity * fade * ((appearance.trailOpacity??100)/100), (.36 + thickness * fade) * pixelScale / 2);
        offset += STRIDE;
      }
    }
    for (const path of frame.paths) {
      if (path.future) continue;
      if (path.focus) focus = path;
      else append(path);
    }
    if (focus) append(focus);
    tails.draw(count);

    const points = marks.prepare(frame.visible.length);
    offset = 0;
    for (const p of frame.visible) {
      const near = Math.min(1, 1800 / p.range);
      const lit = !p.old && p.elevation > 10 && (p.sunlit || p.elevation > 24 || appearance.color !== 'sunlight');
      write(points, offset, p.x, p.y, p.x, p.y, skyMarkerColor(p,appearance),
        p.old ? .22 + near * .16 : .58 + near * .28, skyMarkerRadius(p,appearance,scale)*pixelRatio,
        lit ? (3.9 + 3.2 * near) * pixelScale : 0, p.sunlit ? .43 : .29);
      offset += STRIDE;
    }
    marks.draw(frame.visible.length);
  };
}

export function skyLayer(canvas, repaint) {
  let draw, attempted = false;
  function initialize() {
    attempted = true;
    try {
      const gl = canvas.getContext('webgl2', { depth: false, alpha: true, antialias: false, stencil: false });
      if (gl) draw = setup(gl);
    } catch (error) {
      console.warn('Sky chart using Canvas 2D.', error);
    }
  }
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    draw = undefined;
    repaint();
  });
  canvas.addEventListener('webglcontextrestored', () => { initialize(); repaint(); });
  return (...args) => {
    if (!attempted) initialize();
    if (!draw) return false;
    try { draw(...args); return true; }
    catch (error) {
      console.warn('Sky chart using Canvas 2D.', error);
      draw = undefined;
      return false;
    }
  };
}

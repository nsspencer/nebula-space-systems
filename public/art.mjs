import { sizeSurface, DEFAULT_APPEARANCE, skyMarkerColor, skyMarkerRadius } from './display.mjs';
import { skyLayer } from './sky-gpu.mjs';

const TAU = Math.PI * 2;
const INK = '#0c1821';
const SUN_COLOR = [255, 204, 116];
const MOON_COLOR = [208, 230, 245];

function rgba(color, alpha) {
  return `rgba(${color[0]},${color[1]},${color[2]},${alpha})`;
}

function ring(context, x, y, radius) {
  context.beginPath();
  context.arc(x, y, radius, 0, TAU);
  context.stroke();
}

function line(context, x, y, endX, endY) {
  context.beginPath();
  context.moveTo(x, y);
  context.lineTo(endX, endY);
  context.stroke();
}

function glow(context, x, y, radius, color, alpha) {
  const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, rgba(color, alpha));
  gradient.addColorStop(.25, rgba(color, alpha * .38));
  gradient.addColorStop(1, rgba(color, 0));
  context.fillStyle = gradient;
  context.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function tickPoint(chart, angle, radius) {
  return [chart.x + Math.sin(angle) * radius, chart.y - Math.cos(angle) * radius];
}

function atlas(context, chart, width, height, {grid=true,transparent=false,specks=9500,reserve,pixelRatio=1}={}) {
  const { x, y, r, scale } = chart;
  context.clearRect(0, 0, width, height);
  if (!transparent) {
    glow(context, x, y, r * 1.25, [74, 125, 142], .25);
    glow(context, x + r * .24, y + r * .44, r * .85, [55, 105, 118], .12);
    const dome = context.createRadialGradient(x - r * .18, y - r * .28, 0, x, y, r * 1.15);
    dome.addColorStop(0, '#1a2b39');
    dome.addColorStop(.52, '#122330');
    dome.addColorStop(.85, '#11202a');
    dome.addColorStop(1, '#0e1720');
    context.beginPath();
    context.arc(x, y, r, 0, TAU);
    context.fillStyle = dome;
    context.fill();

    context.save();
    context.clip();
    glow(context, x - r * .37, y + r * .5, r * .87, [180, 114, 65], .12);
    glow(context, x + r * .45, y - r * .32, r, [58, 136, 171], .1);
    let random = 14871;
    for (let speck = 0; speck < specks; speck += 1) {
      random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
      const px = x + (random / 2 ** 32 - .5) * r * 2;
      random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
      const py = y + (random / 2 ** 32 - .5) * r * 2;
      context.fillStyle = speck % 7 === 0 ? 'rgba(168,191,205,.13)' : 'rgba(5,9,12,.17)';
      context.fillRect(px, py, scale, scale);
    }
    context.restore();
  }
  if (!grid) {
    context.strokeStyle='rgba(218,177,121,.57)';
    context.lineWidth=scale;
    ring(context,x,y,r);
    return;
  }

  context.lineWidth = .85 * scale;
  context.strokeStyle = 'rgba(183,203,207,.155)';
  for (const elevation of [15, 30, 45, 60, 75]) ring(context, x, y, r * (1 - elevation / 90));
  for (let azimuth = 0; azimuth < 360; azimuth += 15) {
    context.strokeStyle = azimuth % 90 === 0 ? 'rgba(198,211,211,.18)' : 'rgba(173,199,207,.085)';
    const inner = tickPoint(chart, azimuth * TAU / 360, r * .165);
    const outer = tickPoint(chart, azimuth * TAU / 360, r);
    line(context, ...inner, ...outer);
  }

  context.strokeStyle = 'rgba(218,177,121,.57)';
  context.lineWidth = 1.13 * scale;
  ring(context, x, y, r);
  context.strokeStyle = 'rgba(218,177,121,.31)';
  context.lineWidth = .9 * scale;
  ring(context, x, y, r + 13 * scale);
  for (let azimuth = 0; azimuth < 360; azimuth += 2.5) {
    const major = azimuth % 15 === 0;
    const a = azimuth * TAU / 360;
    context.strokeStyle = major ? 'rgba(231,193,137,.58)' : 'rgba(170,190,196,.3)';
    context.lineWidth = (major ? 1 : .68) * scale;
    line(context, ...tickPoint(chart, a, r + (major ? 3 : 8) * scale), ...tickPoint(chart, a, r + 13 * scale));
  }

  context.font = `${11 * scale}px Plex, monospace`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  for (const [heading, azimuth] of [['N', 0], ['E', 90], ['S', 180], ['W', 270]]) {
    const a = azimuth * TAU / 360;
    const [labelX, labelY] = tickPoint(chart, a, r + 28 * scale);
    context.fillStyle = '#edcc98';
    context.font = `${17 * scale}px Cormorant, Georgia`;
    context.fillText(heading, labelX, labelY);
    reserve?.(labelX,labelY,11*scale,11*scale);
  }

  if (r >= 220*pixelRatio) {
    context.font = `${8.6 * scale}px Plex, monospace`;
    context.fillStyle = 'rgba(181,202,209,.6)';
    for (const azimuth of [30, 60, 120, 150, 210, 240, 300, 330]) {
      const [labelX, labelY] = tickPoint(chart, azimuth * TAU / 360, r + 25 * scale);
      context.fillText(String(azimuth).padStart(3, '0') + '°', labelX, labelY);
      reserve?.(labelX,labelY,12*scale,6*scale);
    }
  }

  context.textAlign = 'left';
  context.font = `${8.5 * scale}px Plex, monospace`;
  for (const elevation of [15, 30, 45, 60, 75]) {
    const [labelX, labelY] = tickPoint(chart, Math.PI / 2, r * (1 - elevation / 90));
    context.fillStyle = 'rgba(186,203,209,.66)';
    context.fillText(`${elevation}°`, labelX + 4 * scale, labelY - 7 * scale);
    reserve?.(labelX+12*scale,labelY-7*scale,9*scale,6*scale);
  }
  context.strokeStyle = '#d7bd8b86';
  context.lineWidth = .8 * scale;
  ring(context, x, y, 5 * scale);
  reserve?.(x,y,9*scale,9*scale);
  line(context, x - 9 * scale, y, x + 9 * scale, y);
  line(context, x, y - 9 * scale, x, y + 9 * scale);
}

function celestialGlyph(context, x, y, size, isSun, color) {
  context.strokeStyle = color;
  context.lineWidth = size * .18;
  if (isSun) {
    for (let ray = 0; ray < 8; ray += 1) {
      const angle = ray * TAU / 8;
      const dx = Math.cos(angle) * size;
      const dy = Math.sin(angle) * size;
      line(context, x + dx * 1.2, y + dy * 1.2, x + dx * 1.65, y + dy * 1.65);
    }
  }

  context.beginPath();
  context.arc(x, y, size, 0, TAU);
  context.fillStyle = INK;
  context.fill();
  context.stroke();
  context.fillStyle = color;
  context.beginPath();
  if (isSun) {
    context.arc(x, y, size * .64, 0, TAU);
  } else {
    const inner = size * .83;
    context.arc(x, y, inner, Math.PI / 3, 5 * Math.PI / 3);
    context.quadraticCurveTo(x - inner, y, x + inner / 2, y + inner * Math.sqrt(3) / 2);
    context.closePath();
  }
  context.fill();
}

function elevationRing(c,chart,minElevation,display){
  if(!(minElevation>0&&minElevation<90)||display?.maskOpacity===0)return;
  c.save();
  c.strokeStyle=display?.maskColor??'#f3bc74';
  c.lineWidth=chart.scale*(display?.maskWidth??1);
  c.globalAlpha*=(display?.maskOpacity??100)/100;
  c.setLineDash([4*chart.scale,4*chart.scale]);
  ring(c,chart.x,chart.y,chart.r*(1-minElevation/90));
  c.restore();
}

// Studio sky windows draw directly into the comparison canvas. Never
// allocate a second full-size backdrop or repaint the fine grain each tick.
export function comparisonSky(c,chart,{grid,transparent,minElevation,bodies,reserve,pixelRatio,display}){
  c.save();
  atlas(c,chart,c.canvas.width,c.canvas.height,{grid,transparent,specks:0,reserve,pixelRatio});
  elevationRing(c,chart,minElevation,display);
  drawCelestialBodies(c,chart,bodies.filter(b=>b.elevation>=0),reserve);
  c.restore();
}

function drawCelestialBodies(context, chart, bodies = [],reserve) {
  const { r, scale } = chart;
  context.save();
  context.lineCap = 'round';

  for (const body of bodies) {
    const below = body.elevation < 0;
    const radius = below ? r + 5 * scale : r;
    const x = chart.x + body.x * radius;
    const y = chart.y + body.y * radius;
    const isSun = body.name === 'Sun';
    const margin=(isSun?10:7)*scale;
    reserve?.(x,y,margin,margin);
    const color = isSun ? SUN_COLOR : MOON_COLOR;

    if (!below) glow(context, x, y, 20 * scale, color, .46);
    celestialGlyph(context, x, y, (below ? 3.9 : 5) * scale, isSun, rgba(color, below ? .73 : 1));
  }
  context.restore();
}

function drawSatellitePaths(context, chart, paths, colorMode, forecastOnly,appearance) {
  const { x, y, r, scale } = chart;
  const tones = new Map();
  const strokes = [];
  let forecast;
  for (const trail of paths) {
    if (forecastOnly && !trail.future) continue;
    const color = skyMarkerColor(trail.target,appearance,trail.focus);
    if (trail.future) {
      forecast = { color, points: trail.points };
      continue;
    }

    // Group by the exact RGB and opacity once per trail. Age is already a
    // number shared across tracks, so it needs no per-segment string key.
    const alpha = trail.focus ? 94 : trail.target.old ? 28 : (trail.target.sunlit || colorMode !== 'sunlight' ? 64 : 48);
    const tone = (alpha << 24) | (color[0] << 16) | (color[1] << 8) | color[2];
    let ages = tones.get(tone);
    if (!ages) tones.set(tone, ages = new Map());
    const coords = trail.coords;
    const length = coords ? coords.length / 3 : trail.points.length;
    for (let index = 1; index < length; index += 1) {
      const current = coords || trail.points[index - 1];
      const older = coords || trail.points[index];
      const a = coords ? (index - 1) * 3 : 0, b = coords ? index * 3 : 0;
      const age = (current[a + 2] + older[b + 2]) / 2;
      let stroke = ages.get(age);
      if (!stroke) {
        const fade = (1 - age) ** (appearance.trailFade??1.7);
        const thickness = trail.focus ? 1.65 : .92;
        stroke = { path: new Path2D(), style: rgba(color, alpha / 100 * fade*((appearance.trailOpacity??100)/100)), width: (.36 + thickness * fade) * scale, age, focus: trail.focus };
        ages.set(age, stroke);
        strokes.push(stroke);
      }
      stroke.path.moveTo(x + current[a] * r, y + current[a + 1] * r);
      stroke.path.lineTo(x + older[b] * r, y + older[b + 1] * r);
    }
  }

  context.lineCap = 'round';
  for (const stroke of strokes.sort((a, b) => Number(a.focus) - Number(b.focus) || b.age - a.age)) {
    context.strokeStyle = stroke.style;
    context.lineWidth = stroke.width;
    context.stroke(stroke.path);
  }

  if (forecast) {
    context.setLineDash([2.2 * scale, 4.4 * scale]);
    context.lineWidth = 1.35 * scale;
    context.strokeStyle = rgba(forecast.color, .45);
    context.beginPath();
    for (const [index, point] of forecast.points.entries()) {
      if (!point) break;
      const px = x + point[0] * r;
      const py = y + point[1] * r;
      if (index === 0) context.moveTo(px, py);
      else context.lineTo(px, py);
    }
    context.stroke();
    context.setLineDash([]);
  }
}

export function createAtlas(canvas) {
  const context = canvas.getContext('2d', { alpha: true });
  const base = document.createElement('canvas');
  const field = document.createElement('canvas');
  for (const layer of [base, field]) {
    layer.className = 'sky-layer';
    layer.setAttribute('aria-hidden', 'true');
    canvas.before(layer);
  }
  let chart;
  let flightZoom = false,exportRatio=0;
  let lastFrame, lastAppearance,paintGuides;
  const drawField = skyLayer(field, () => render(lastFrame, lastAppearance));

  function resize() {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    const pixelRatio = exportRatio || (flightZoom ? Math.min(2.5, Math.max(1.8, window.devicePixelRatio || 1)) : Math.min(2, window.devicePixelRatio || 1));
    if (chart?.width === width && chart.height === height && chart.pixelRatio === pixelRatio) return;
    const scale = Math.max(.85, Math.min(1.25, Math.min(width, height) / 660));
    const r = Math.max(1,Math.min(width, height) / 2 - 39 * scale);
    chart = { x: width / 2, y: height / 2, r, scale, width, height, pixelRatio };
    for(const surface of [field,base,canvas])sizeSurface(surface,Math.round(width*pixelRatio),Math.round(height*pixelRatio));
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    const staticContext = base.getContext('2d');
    staticContext.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    atlas(staticContext, chart, width, height);
  }

  function render(frame, appearance = DEFAULT_APPEARANCE) {
    lastFrame = frame;
    lastAppearance = appearance;
    resize();
    if (!chart) return;
    const { x, y, r, scale, width, height } = chart;
    const position = point => [x + point.x * r, y + point.y * r];
    const accelerated = drawField(chart, frame, appearance);
    const renderer = accelerated ? 'webgl2' : 'canvas2d';
    if (canvas.dataset.renderer !== renderer) {
      field.hidden = !accelerated;
      canvas.dataset.renderer = renderer;
    }
    context.clearRect(0, 0, canvas.width / chart.pixelRatio, canvas.height / chart.pixelRatio);
    if (!frame) return;

    context.save();
    context.beginPath();
    context.arc(x, y, r, 0, TAU);
    context.clip();
    if(!flightZoom)elevationRing(context,chart,appearance.minElevation,appearance);
    drawSatellitePaths(context, chart, frame.paths, appearance.color, accelerated,appearance);

    if (!accelerated) for (const point of frame.visible) {
      const [px, py] = position(point);
      const color = skyMarkerColor(point,appearance);
      const closeness = Math.min(1, 1800 / point.range);
      if (!point.old && point.elevation > 10 && (point.sunlit || point.elevation > 24 || appearance.color !== 'sunlight')) {
        glow(context, px, py, (3.9 + 3.2 * closeness) * scale, color, point.sunlit ? .43 : .29);
      }
      context.fillStyle = rgba(color, point.old ? .22 + closeness * .16 : .58 + closeness * .28);
      context.beginPath();
      context.arc(px, py, skyMarkerRadius(point,appearance,scale), 0, TAU);
      context.fill();
    }
    context.restore();

    const featured = frame.featured;
    const guides=(appearance.geometry?.length||appearance.paths?.length)&&!flightZoom&&paintGuides;
    // The Sun and Moon are behind the orbital foreground. Keep their
    // glyphs clear of movable captions even as a pass crosses a disc.
    const bodies=guides?[]:null;
    drawCelestialBodies(context,chart,frame.bodies,bodies&&((x,y,r)=>bodies.push([x-r,y-r,2*r,2*r])));
    if (!featured) {
      if(guides)guides(context,chart,frame,null,bodies);
      return;
    }
    const [px, py] = position(featured);
    const size = Math.max(8*scale,skyMarkerRadius(featured,appearance,scale)+2*scale);
    const accent = skyMarkerColor(featured,appearance,true);
    const direction = px > x ? -1 : 1;
    const elbow=Math.max(24*scale,size+8*scale);
    const textX = px + direction * (elbow+24*scale);
    const labelY = py - 16 * scale;
    const label = featured.name.length > 22 ? featured.name.slice(0, 20) + '…' : featured.name;
    const font = `${9.5 * scale}px Plex, monospace`;
    glow(context, px, py, 20 * scale, accent, .54);
    if(guides){
      context.font=font;
      const width=context.measureText(label).width;
      guides(context,chart,frame,{
        left:textX+direction*3-(direction<0?width:0),top:labelY-13*scale,width,height:13*scale,
        radius:size,from:{x:px,y:py},bend:{x:px+direction*elbow,y:labelY},to:{x:textX,y:labelY}
      },bodies);
    }
    context.strokeStyle = rgba(accent, .83);
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(px, py - size);
    context.lineTo(px + size, py);
    context.lineTo(px, py + size);
    context.lineTo(px - size, py);
    context.closePath();
    context.stroke();
    context.fillStyle = '#fff0ca';
    context.beginPath();
    context.arc(px, py, 2.2 * scale, 0, TAU);
    context.fill();
    if (flightZoom) return;
    context.strokeStyle = rgba(accent, .51);
    context.beginPath();
    context.moveTo(px + direction * size, py - 2.5 * scale);
    context.lineTo(px + direction * elbow, labelY);
    context.lineTo(textX, labelY);
    context.stroke();
    context.textAlign = direction > 0 ? 'left' : 'right';
    context.textBaseline = 'bottom';
    context.font = font;
    context.strokeStyle = INK;
    context.lineWidth = 3.5;
    context.strokeText(label, textX + direction * 3, labelY - 1);
    context.fillStyle = appearance.color === 'sunlight'&&!appearance.markers?.styles?.get(+featured.id)?.color ? '#ffda9d' : rgba(accent, 1);
    context.fillText(label, textX + direction * 3, labelY - 1);
  }

  function hit(frame, localX, localY) {
    if (!chart || !frame) return null;
    let distance = Infinity;
    let nearest;
    for (const point of frame.visible) {
      const separation = Math.hypot(localX - (chart.x + point.x * chart.r), localY - (chart.y + point.y * chart.r));
      if (separation < distance && separation < Math.max(12,skyMarkerRadius(point,lastAppearance,chart.scale))) { nearest = point; distance = separation; }
    }
    return nearest;
  }

  function screenPoint(point) {
    if (!point || !chart) return null;
    const bounds = canvas.getBoundingClientRect();
    return { x: bounds.left + chart.x + point.x * chart.r, y: bounds.top + chart.y + point.y * chart.r };
  }

  return {
    render, hit, screenPoint, redrawBase: () => { chart = null; },
    scale:()=>chart?.scale??1,
    get chart(){return chart;},
    setGuides(fn){paintGuides=fn;},
    // Attached panels need the new projection before the first export draw.
    captureResolution(k){exportRatio=k;resize();},
    setFlightZoom(value) { flightZoom = value; },
  };
}

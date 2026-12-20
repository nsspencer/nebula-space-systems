import * as THREE from 'three';
import { globeRotation, orbitControl } from './orbit-camera.mjs';

const base = '/orbit-assets/spaceports/';
const kinds = { Land:'Land', Air:'Air departure', Sea:'Offshore' };
const kind = s => s.modes.length > 1 ? 'Land + air' : kinds[s.type];
const fold = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const years = s => !s.attempts ? 'In development' : s.first === s.last ? String(s.first) : s.first+'–'+s.last;
const degrees = (n,d) => Math.abs(n).toFixed(2)+'°'+d[Number(n<0)];

// Same Earth-fixed axes and WGS84 ellipsoid as the globe and satellite tracks.
export function surfacePoint([longitude,latitude]) {
  const lat = THREE.MathUtils.degToRad(latitude), lon = THREE.MathUtils.degToRad(longitude);
  const normal = new THREE.Vector3(Math.cos(lat)*Math.cos(lon), Math.sin(lat), -Math.cos(lat)*Math.sin(lon));
  const b2 = (6356.752 / 6378.137)**2;
  const point = normal.clone().multiplyScalar(1/Math.sqrt(1-(1-b2)*normal.y**2));
  point.y *= b2;
  return { point, normal };
}

const R = 6378137;
const smooth = THREE.MathUtils.smoothstep;
const clamp = THREE.MathUtils.clamp;
const axis = new THREE.Vector3(0,1,0);

// A right-handed tangent frame. Both model vertices and camera offsets use
// meters. Only the shared Earth scene uses equatorial radii.
export function siteFrame(site) {
  const east = new THREE.Vector3().crossVectors(axis,site.normal).normalize();
  const south = new THREE.Vector3().crossVectors(east,site.normal);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(east,site.normal,south));
}

export function sitePose(site, bearing, elevation, range, lift) {
  return localPose(site, globeRotation(bearing - Math.PI/2, elevation), range, lift);
}

function localPose(site, view, range, lift) {
  const rotation = siteFrame(site).multiply(view);
  const aim = site.point.clone().addScaledVector(site.normal,lift/R);
  const position = new THREE.Vector3(0,0,range/R).applyQuaternion(rotation).add(aim);
  return {position,rotation};
}

function approachCamera() {
  let active, destination, start, progress = 0, last;
  let zoom, target;
  const orbit = orbitControl({floor:Math.sin(.015)});
  const home = globeRotation(.55-Math.PI/2,.53);
  function reset(instant=false) {
    orbit.aim(home,instant);
    target = 0;
  }
  function focus(site) {
    if(site === active && destination === site) { reset(); return; }
    destination = site;
    start = null;
  }
  function steer(dx,dy,dz) {
    if (!destination) return false;
    orbit.drag(dx,dy);
    target = clamp(target+dz,-1.52,5.5);
    return true;
  }
  function apply(camera,now,reduced) {
    const dt = Math.min(.10,Math.max(0,(now-(last??now))*.001));
    last = now;
    // Leave one site before descending to the next, even when a selection
    // changes halfway down. The ordinary globe camera keeps moving underneath.
    if (active && destination !== active) {
      progress = reduced ? 0 : Math.max(0,progress-dt/1.38);
      if (progress===0) active = null;
    }
    if (!active && destination) {
      active = destination;
      reset(true);
      zoom = target;
      start = now;
    }
    if (!active) return;
    if (destination === active) {
      if(start==null) start = now - progress*2500;
      if (reduced || now-start>360) progress = reduced ? 1 : Math.min(1,progress+dt/2.45);
    }
    const ease = reduced ? 1 : 1-Math.exp(-dt*12);
    orbit.follow(ease);
    const direction = new THREE.Vector3(0,0,1).applyQuaternion(orbit.current);
    const elevation = Math.asin(clamp(direction.y,-1,1));
    zoom += (target-zoom)*ease;
    if (progress===0) return;
    const air = active.type==='Air', sea = active.type==='Sea';
    const fit = (air?760:sea?345:495)/Math.min(1,camera.aspect*1.13);
    // Keep the camera outside buildings during a low pass.
    const meters = Math.max((air?310:sea?130:210)*Math.cos(elevation),fit*Math.exp(zoom));
    const blend = smooth(progress,0,1);
    const range = Math.exp(THREE.MathUtils.lerp(Math.log(camera.position.distanceTo(active.point)*R),Math.log(meters),blend));
    const slope = smooth(Math.log(range/fit),.15,3.65);
    // Blend toward overhead only during the automatic descent. Once there,
    // even a very wide view responds fully to either drag axis.
    const overhead = new THREE.Quaternion().setFromUnitVectors(direction,axis);
    const view = new THREE.Quaternion().slerp(overhead,slope*(1-blend)).multiply(orbit.current);
    const pose = localPose(active,view,range,(air?15:sea?20:40)*(1-slope)*Math.min(1,range/340)*smooth(elevation,.01,.32));
    const align = smooth(progress,0,.28);
    camera.position.lerp(pose.position,align);
    // The chord between widely separated sites can pass through the planet.
    // Keep the transition outside the globe when changing sites mid-flight.
    if (align<1) camera.position.setLength(Math.max(camera.position.length(),1+.035*(1-align)));
    // Ease from north-up into the orbital bearing before tilting down.
    camera.quaternion.slerp(pose.rotation,smooth(progress,0,.53));
    camera.updateMatrixWorld();
    return {site:active,range,altitude:(camera.position.clone().sub(active.point).dot(active.normal)*R)};
  }
  function cancel() { active = destination = null; progress = 0; }
  return {focus,steer,apply,cancel, get leaving() { return target>=5.5; }, get active(){return active;}};
}

// Reconstruct a small, high-resolution tangent surface where the orbital
// imagery runs out of detail. Its feathered edge meets the geodetic basemap.
function createGround() {
  const material = new THREE.MeshStandardMaterial({roughness:.94,transparent:true,depthWrite:false});
  const sea={value:0}, lights={value:0}, road={value:0};
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms,{siteSea:sea,siteLights:lights,siteRoad:road});
    shader.vertexShader = 'varying vec3 localPoint;\n'+shader.vertexShader.replace('#include <begin_vertex>',
      '#include <begin_vertex>\n localPoint=position;');
    shader.fragmentShader = `
      varying vec3 localPoint;
      uniform float siteSea, siteLights, siteRoad;
      float hash21(vec2 p) {
        vec3 p3=fract(vec3(p.xyx)*vec3(.1031,.103,.0973));
        p3+=dot(p3,p3.yzx+33.33);
        return fract((p3.x+p3.y)*p3.z);
      }
      float grain(vec2 p) {
        vec2 u=fract(p); u=u*u*(3.-2.*u);
        vec2 n=floor(p);
        return mix(mix(hash21(n),hash21(n+vec2(1,0)),u.x),
                   mix(hash21(n+vec2(0,1)),hash21(n+1.),u.x),u.y);
      }
    ` + shader.fragmentShader.replace('#include <color_fragment>',`
      vec2 q=localPoint.xz;
      float r=length(q);
      float a=grain(q*.009), b=grain(q*.037), c=grain(q*.21);
      float d=grain(q*1.12);
      float g=a*.34+b*.29+c*.22+d*.15;
      float fade=1.-smoothstep(280.,1650.,r+340.*(g-.5));
      diffuseColor.a*=fade;
      if(siteSea>.5) {
        float wave=grain(q*vec2(.26,1.8)+3.*b);
        diffuseColor.rgb*=.53+g*.43+.62*wave+smoothstep(.88,1.,wave)*1.65;
      } else {
        diffuseColor.rgb*=.31+1.19*g+.45*d;
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.21,.153,.074),.26*smoothstep(.4,.8,a*.58+b*.28+c*.14));
        if(siteRoad>.5 && q.x < -115.) {
          float side=abs(q.y-84.64-45.*smoothstep(265.,570.,-q.x));
          float line=1.-smoothstep(9.,11.,side);
          diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.051,.059,.063)*(.94+.12*d),line);
          if(side<.28 && mod(q.x,22.)<9.) diffuseColor.rgb+=vec3(.43,.36,.21);
        }
      }
    `).replace('#include <emissivemap_fragment>',`
      totalEmissiveRadiance+=siteLights*vec3(.055,.031,.014)*exp(-length(localPoint.xz)*.006);
    `);
  };
  const plane = new THREE.PlaneGeometry(3600,3600,48,48).rotateX(-Math.PI/2);
  const p = plane.attributes.position;
  for(let i=0;i<p.count;i++) {
    const r = Math.hypot(p.getX(i),p.getZ(i));
    p.setY(i,-(Math.max(0,r-240)**2)/(2*R));
  }
  const ground = new THREE.Mesh(plane,material);
  ground.receiveShadow = true;
  const land = {alpine:0x717e72,forest:0x4b613f,coast:0x778348,island:0x667945,tropical:0x4a682e,
    steppe:0xa48e60,desert:0xc59c67};
  function update(site,day,range) {
    sea.value = Number(site.type==='Sea');
    road.value = Number(site.type==='Land');
    lights.value = 1-day;
    material.color.setHex(sea.value ? 0x135065 : land[site.terrain]);
    material.opacity = 1-smooth(range,3700,12000);
  }
  return {ground,update};
}

// A single instanced draw provides scale cues at the perimeter. Keep the
// aprons and access road clear. These are illustrative landscape details.
function vegetation() {
  const positions=[],colors=[];
  function add(part,color) {
    const faces=part.index ? part.toNonIndexed() : part;
    positions.push(...faces.attributes.position.array);
    for(let i=0;i<faces.attributes.position.count;i++) colors.push(...color);
  }
  add(new THREE.CylinderGeometry(.024,.045,.55,5,1,true).translate(0,.27,0),[.075,.027,.012]);
  const crown=new THREE.IcosahedronGeometry(1,0);
  for(const [x,y,z,r,col] of [[0,.75,0,.27,0x66883b],[.16,.54,.04,.25,0x416a32],
    [-.12,.57,-.1,.24,0x4b7535],[-.06,.53,.16,.23,0x55813d]]) {
    add(crown.clone().scale(r,r*1.14,r).translate(x,y,z),new THREE.Color(col).toArray());
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.computeVertexNormals();
  const grove = new THREE.InstancedMesh(geometry,new THREE.MeshStandardMaterial({roughness:1,vertexColors:true}),1050);
  grove.castShadow = grove.receiveShadow = true;
  let last;
  function place(site,range) {
    grove.visible = range<4700 && site.type!=='Sea' && site.terrain!=='desert';
    if (!grove.visible || last===site) return;
    last = site;
    const tree = new THREE.Object3D();
    let seed = Math.round((site.coordinates[0]+181)*100);
    const random = () => (seed=Math.imul(1664525,seed)+1013904223>>>0)/4294967296;
    const open = site.terrain==='steppe';
    const inner = site.type==='Air' ? 355 : 226;
    let count=0;
    for(let j=0;j<60;j++) {
      const angle=random()*2*Math.PI, radius=inner+60+random()**1.7*610;
      for(let i=0;i<17;i++) {
        const x=radius*Math.sin(angle)+random()*110-55, z=radius*Math.cos(angle)+random()*110-55;
        if (Math.hypot(x,z)<inner || x<0 && z>58 && z<153) continue;
        const height=(4+random()*13)*(open ? .25 : 1);
        tree.position.set(x,-.05,z);
        tree.rotation.y=random()*6.28;
        tree.scale.set(height,height,height);
        tree.updateMatrix();
        grove.setMatrixAt(count,tree.matrix);
        grove.setColorAt(count++,new THREE.Color(.52+random()*.4,.51+random()*.43,.6+random()*.24));
      }
    }
    grove.count=count;
    grove.instanceMatrix.needsUpdate = grove.instanceColor.needsUpdate = true;
    grove.computeBoundingSphere();
  }
  return {grove,place};
}

export async function createSpaceports(deselect, center) {
  const response = await fetch(base+'sites.geojson');
  if (!response.ok) throw Error('Missing spaceport catalog');
  const catalog = await response.json();
  const get = id => document.getElementById('site-'+id);
  const pins = get('pins'), directory = get('directory'), browser = get('browser');
  const results = get('results'), query = get('query'), type = get('type'), era = get('era');
  const selection = get('selection');
  const approach = approachCamera();
  const all = catalog.features.map(({properties:s, geometry:{coordinates}}) => {
    const pin = document.createElement('button');
    pin.type = 'button';
    pin.className = 'site-pin';
    pin.dataset.kind = s.type;
    pin.dataset.site = s.id;
    pin.hidden = true;
    const label = document.createElement('span');
    pin.append(label);
    pins.append(pin);
    const site = {...s, coordinates, ...surfacePoint(coordinates), pin, label, screen:new THREE.Vector3(),
      terms:fold([s.name,s.region,s.alias,s.id,...s.codes].join(' '))};
    pin.addEventListener('click', () => {
      if (site.members.length === 1) choose(site);
      else {
        cluster = site.members.slice();
        list();
        browser.showPopover();
      }
    });
    return site;
  });
  get('stamp').textContent = catalog.updated;
  let filtered = all, selected = null, cluster = null;
  function list() {
    const rows = cluster || filtered;
    results.replaceChildren();
    get('matches').textContent = cluster ? rows.length+' nearby sites' : rows.length+' of '+all.length+' locations';
    get('reset').hidden = !cluster && !query.value && !type.value && !era.value;
    for (const site of rows) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.kind = site.type;
      button.dataset.site = site.id;
      button.setAttribute('aria-pressed', String(site === selected));
      const text = document.createElement('span'), sub = document.createElement('small'), date = document.createElement('small');
      text.textContent = site.name;
      sub.textContent = site.region+' · '+kind(site);
      date.textContent = years(site);
      text.append(sub);
      button.append(text,date);
      button.addEventListener('click', () => choose(site));
      results.append(button);
    }
    if (!rows.length) results.textContent = 'No matching launch sites';
    results.scrollTop = 0;
  }
  function filter() {
    cluster = null;
    const words = fold(query.value.trim()).split(/\s+/);
    filtered = all.filter(s => (!type.value || s.modes.includes(type.value)) && (!era.value || s.era === era.value)
      && words.every(w => s.terms.includes(w)));
    if (selected && !filtered.includes(selected)) deselect();
    get('count').textContent = 'Launch sites · '+filtered.length;
    list();
  }
  function reset() {
    query.value = type.value = era.value = '';
    filter();
  }
  get('reset').onclick = reset;
  query.oninput = filter;
  type.onchange = era.onchange = filter;
  query.onkeydown = event => {
    if (event.key === 'Enter') results.querySelector('button')?.click();
  };
  browser.addEventListener('toggle', () => {
    if (!browser.matches(':popover-open')) cluster = null;
    else list();
  });
  function clear() {
    selected = null;
    approach.focus(null);
    selection.hidden = true;
    delete selection.dataset.model;
  }
  function choose(site) {
    if (browser.matches(':popover-open')) browser.hidePopover();
    deselect();
    selected = site;
    approach.focus(site);
    site.retryAt = 0;
    const [lon,lat] = site.coordinates;
    document.getElementById('orbit-norad').textContent = kind(site)+' · '+site.region;
    const attempts = site.attempts ? site.attempts.toLocaleString('en-US')+' orbital attempt'+(site.attempts===1?'':'s')+' · ' : '';
    get('history').textContent = attempts+years(site)+'  /  ≈ '+degrees(lat,'NS')+' '+degrees(lon,'EW');
    get('save').href = base+site.model;
    get('source').href = site.source;
    selection.hidden = false;
    center(site);
    document.getElementById('orbit-canvas').focus({preventScroll:true});
  }
  get('dismiss').onclick = deselect;
  get('center').onclick = () => approach.focus(selected);

  // Express the globe camera in the local tangent frame, retaining the same
  // perspective projection. A meter-scale depth range resolves painted lines
  // separated from the pavement by centimeters, even on mobile WebGL.
  const landscape = new THREE.Scene(), frame = new THREE.Group();
  const localCamera = new THREE.PerspectiveCamera(48,1,.25,64000);
  const inverse = new THREE.Quaternion();
  const ground = createGround();
  const trees = vegetation();
  const sunlightMap = {value:null}, useSunlightMap = {value:false};
  function receiveClouds(material) {
    const prepare = material.onBeforeCompile;
    const key = material.customProgramCacheKey();
    material.customProgramCacheKey = () => key + '-cloud-shadows';
    material.onBeforeCompile = (shader,renderer) => {
      prepare.call(material,shader,renderer);
      Object.assign(shader.uniforms,{sunlightMap,useSunlightMap});
      shader.vertexShader = 'varying vec2 sunlightUV;\n'+shader.vertexShader.replace('#include <project_vertex>',`
        #include <project_vertex>
        vec4 sitePosition = vec4(transformed,1.);
        #ifdef USE_INSTANCING
          sitePosition = instanceMatrix * sitePosition;
        #endif
        sunlightUV = (modelMatrix * sitePosition).xz / 4000. + .5;
      `);
      shader.fragmentShader = `
        uniform bool useSunlightMap;
        uniform sampler2D sunlightMap;
        varying vec2 sunlightUV;
      `+shader.fragmentShader.replace('#include <lights_fragment_end>',`
        #include <lights_fragment_end>
        if (useSunlightMap) {
          float transmission = texture2D(sunlightMap,sunlightUV).r;
          reflectedLight.directDiffuse *= transmission;
          reflectedLight.directSpecular *= transmission;
        }
      `);
    };
  }
  receiveClouds(ground.ground.material);
  receiveClouds(trees.grove.material);
  const key = new THREE.DirectionalLight(0xffebca);
  const sky = new THREE.HemisphereLight(0xe0edff,0x877861);
  const flood = new THREE.DirectionalLight(0xffd49a);
  flood.position.set(-2,4,3);
  key.shadow.mapSize.set(1024,1024);
  Object.assign(key.shadow.camera,{left:-320,right:320,top:320,bottom:-320,near:100,far:1850});
  key.shadow.camera.updateProjectionMatrix();
  key.shadow.bias = -.00034;
  key.shadow.normalBias = .38;
  landscape.add(frame,key,key.target,sky,flood);
  frame.add(ground.ground,trees.grove);
  const cache = new Map();
  function load(site, loader, now) {
    if (cache.has(site) || site.loading || now < (site.retryAt || 0)) return;
    site.loading = true;
    loader.loadAsync(base+site.model).then(({scene}) => {
      scene.visible = false;
      scene.traverse(node => {
        if (!node.isMesh) return;
        node.castShadow = node.receiveShadow = true;
        // Make windows and painted obstruction lights legible after sunset.
        node.material.onBeforeCompile = shader => {
          shader.uniforms.night = lamps;
          shader.fragmentShader = 'uniform float night;\n'+shader.fragmentShader.replace('#include <emissivemap_fragment>',`
            vec3 paint=diffuseColor.rgb;
            float windowLight=step(.049,paint.b)*step(paint.r*2.78,paint.b)*step(paint.b,.086);
            float beacon=step(.83,paint.r)*step(paint.b,.088);
            totalEmissiveRadiance+=night*(windowLight*vec3(.62,.30,.095)+beacon*vec3(2.,.29,.04));
          `);
        };
        receiveClouds(node.material);
      });
      cache.set(site,scene);
      frame.add(scene);
      if (cache.size > 5) {
        const stale = [...cache.keys()].find(s => s !== selected && s !== approach.active);
        const model = cache.get(stale);
        frame.remove(model);
        model.traverse(node => { if (node.isMesh) { node.geometry.dispose(); node.material.dispose(); } });
        cache.delete(stale);
      }
    }).catch(() => { site.retryAt = performance.now()+30000; }).finally(() => { site.loading = false; });
  }
  const lamps = {value:0};
  function render(renderer,loader,camera,w,h,now,sun,view,siteSunlight) {
    if (selected) load(selected,loader,now);
    const near = view && view.range < 28000;
    if (near) {
      const site = view.site;
      sunlightMap.value = siteSunlight(site,now);
      useSunlightMap.value = sunlightMap.value!==null;
      inverse.copy(siteFrame(site)).invert();
      localCamera.position.copy(camera.position).sub(site.point).multiplyScalar(R).applyQuaternion(inverse);
      localCamera.quaternion.copy(inverse).multiply(camera.quaternion);
      if(localCamera.aspect!==camera.aspect || localCamera.fov!==camera.fov) {
        localCamera.aspect=camera.aspect;
        localCamera.fov=camera.fov;
        localCamera.updateProjectionMatrix();
      }
      const model = cache.get(site);
      for(const item of cache.values()) item.visible = item===model;
      const light = site.normal.dot(sun);
      const day = smooth(light,-.09,.13);
      lamps.value = 1-day;
      sky.intensity = .49+day*.96;
      flood.intensity = .49*(1-day);
      sky.color.setHex(0x6595e8).lerp(new THREE.Color(0xd9e9ff),day);
      key.position.copy(sun).applyQuaternion(inverse).multiplyScalar(930);
      key.intensity = 3.1*smooth(light,-.01,.14);
      key.color.setHex(0xff974e).lerp(new THREE.Color(0xfff0d9),smooth(light,.015,.42));
      key.castShadow = renderer.shadowMap.enabled && view.range<4200 && light>.01;
      ground.update(site,day,view.range);
      trees.place(site,view.range);
      if (model && selected===site && selection.dataset.model!==site.id) selection.dataset.model=site.id;
      const auto = renderer.autoClear;
      renderer.autoClear = false;
      try { renderer.clearDepth(); renderer.render(landscape,localCamera); }
      finally { renderer.autoClear = auto; }
    }
    if (selected) {
      const text = selected.retryAt>now ? 'Model unavailable' : near && !cache.has(selected) ? 'Loading site…'
        : view?.site===selected ? (view.altitude>1000 ? (view.altitude/1000).toFixed(1)+' km' : Math.round(view.altitude)+' m')+' above surface · Illustrative site' : 'Approaching site';
      if (get('height').textContent!==text) get('height').textContent=text;
    }
    if (pins.hidden) return;
    const visible = [];
    for (const s of filtered) {
      if (near && s===view.site) continue;
      if (s.normal.dot(camera.position) <= s.normal.dot(s.point)) continue;
      const p = s.screen.copy(s.point).project(camera);
      if (Math.abs(p.x)>1 || Math.abs(p.y)>1 || p.z>1 || p.z< -1) continue;
      s.x = Math.round((1+p.x)*w/2);
      s.y = Math.round((1-p.y)*h/2);
      visible.push(s);
    }
    placePins(visible, w, camera.position.length() < 1.47);
  }
  function renderMap(project, width, close) {
    if (pins.hidden) return;
    const visible = [];
    for (const site of filtered) {
      const [longitude, latitude] = site.coordinates;
      const p = project({ longitude, latitude });
      if (!p) continue;
      site.x = Math.round(p.x);
      site.y = Math.round(p.y);
      visible.push(site);
    }
    placePins(visible, width, close);
    if (selected && get('height').textContent !== 'Ground location') get('height').textContent = 'Ground location';
  }
  function placePins(visible, w, close) {
    // Keep neighbors separable on a phone. A counted marker opens just its members.
    const leaders = [];
    const spacing = w<650 ? 32 : 27;
    for (const site of visible) {
      const group = leaders.find(s => (s.x-site.x)**2+(s.y-site.y)**2 < spacing**2);
      if (group) group.members.push(site);
      else { site.members = [site]; leaders.push(site); }
    }
    for(const s of all) {
      const hidden = !leaders.includes(s);
      if (hidden !== s.pin.hidden) s.pin.hidden = hidden;
    }
    const labels = [];
    for(const s of leaders) {
      const {pin,label,members,x,y} = s;
      const group = members.length>1;
      const signature = members.map(m=>m.id).join(' ');
      if (pin.dataset.members !== signature) {
        pin.dataset.members = signature;
        pin.title = members.map(m=>m.name).join(' · ');
        pin.setAttribute('aria-label',pin.title);
        pin.dataset.count = group ? members.length : '';
        label.textContent = s.name;
      }
      pin.style.transform = 'translate('+x+'px,'+y+'px)';
      const end = x+30+s.name.length*6.6;
      const show = !group && (w>650 || close) && end<w-10 && !leaders.some(m => m!==s && m.x>x && m.x<end+12 && Math.abs(m.y-y)<22)
        && !labels.some(m => m.x<end && m.end>x && Math.abs(m.y-y)<24);
      if (show) labels.push({x,y,end});
      pin.classList.toggle('labeled',show);
    }
  }
  return {
    get selected() { return selected; },
    render,renderMap,clear,applyCamera:approach.apply,
    steer(dx,dy,dz) {
      if (!approach.steer(dx,dy,dz)) return false;
      if (approach.leaving) deselect();
      return true;
    },
    zoomNearest() {
      if(pins.hidden || selected) return false;
      const w=pins.clientWidth, h=pins.clientHeight;
      const distance=s=>Math.hypot(s.x-w/2,s.y-h/2);
      const closest=filtered.filter(s=>!s.pin.hidden).sort((a,b)=>distance(a)-distance(b))[0];
      if(!closest || distance(closest)>Math.min(w,h)*.32) return false;
      choose(closest);
      return true;
    },
    show(id) {
      directory.hidden = pins.hidden = false;
      reset();
      const site = all.find(s=>s.id===id);
      if (site) choose(site);
      else if (id) browser.showPopover();
    },
    hide() {
      if (browser.matches(':popover-open')) browser.hidePopover();
      clear();
      approach.cancel();
      directory.hidden = pins.hidden = true;
    }
  };
}

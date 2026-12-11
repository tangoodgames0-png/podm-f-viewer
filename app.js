

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { HorizontalBlurShader } from 'three/addons/shaders/HorizontalBlurShader.js';
import { VerticalBlurShader } from 'three/addons/shaders/VerticalBlurShader.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const Q = new URLSearchParams(location.search);
const num = (k, d) => (Q.has(k) && Number.isFinite(Number(Q.get(k))) ? Number(Q.get(k)) : d);
const info = (window.__newf = { ready: false, errors: [] });
window.addEventListener('error', (e) => info.errors.push(String(e.message)));
window.addEventListener('unhandledrejection', (e) => info.errors.push(String((e.reason && e.reason.message) || e.reason)));
const SHOT = Q.has('shot');
if (SHOT) document.body.classList.add('shot');
const SMALL = window.matchMedia('(pointer: coarse)').matches || Math.min(screen.width, screen.height) < 700;
const app = document.getElementById('app'), canvas = document.getElementById('c'), loading = document.getElementById('loading');
const rad = THREE.MathUtils.degToRad, clamp = THREE.MathUtils.clamp;

const BG = 0xdbd2d0;

const PRESET_NAME = Q.get('preset') || 'user-c-v1';
let PRESET = { lights: {}, surfaces: {} };
if (PRESET_NAME !== 'none' && /^[\w.\-]+$/.test(PRESET_NAME)) {
  try { const r = await fetch(`assets/newf/presets/${PRESET_NAME}.json`, { cache: 'no-store' }); if (!r.ok) throw new Error(`preset ${PRESET_NAME}: ${r.status}`); PRESET = await r.json(); }
  catch (e) { info.errors.push(String(e.message || e)); }
}
info.preset = PRESET.name || 'none';
const P = (k, d) => num(k, PRESET.lights?.[k] ?? d);
const DEPTH = num('depth', 1);
const WARM = P('warm', 0.45);
const tone = (white, warm) => new THREE.Color().setRGB(...white.map((v, i) => v + (warm[i] - v) * WARM));
const L = {

  exposure: P('exposure', 1.2), key: P('key', 1.75), fill: P('fill', 0.62), env: P('env', 0.96), rim: P('rim', 0),
  ao: P('ao', 0.85), skin: P('skin', 1), shadow: P('shadow', 1),
};

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setClearColor(BG, 1);
renderer.outputColorSpace = THREE.SRGBColorSpace;

const TC = { knee: num('knee', 0.80), peak: num('peak', 0.985), dark: num('dark', 0.7), dlo: num('dlo', 0.02), dhi: num('dhi', 0.30) };
THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment.replace(/vec3 CustomToneMapping\( vec3 color \) \{[^}]*\}/,
  `vec3 CustomToneMapping( vec3 color ) {
    color *= toneMappingExposure;
    float lum = dot( color, vec3( 0.2126, 0.7152, 0.0722 ) );
    color *= mix( ${TC.dark.toFixed(4)}, 1.0, smoothstep( ${TC.dlo.toFixed(4)}, ${TC.dhi.toFixed(4)}, lum ) );
    float top = max( color.r, max( color.g, color.b ) );
    if ( top < ${TC.knee.toFixed(4)} ) return color;
    float d = ${(TC.peak - TC.knee).toFixed(4)};
    float newTop = ${TC.peak.toFixed(4)} - d * d / ( top + d - ${TC.knee.toFixed(4)} );
    color *= newTop / top;
    float g = 1.0 - 1.0 / ( 0.15 * ( top - newTop ) + 1.0 );
    return mix( color, vec3( newTop ), g );
  }`);
renderer.toneMapping = { neutral: THREE.NeutralToneMapping, agx: THREE.AgXToneMapping, aces: THREE.ACESFilmicToneMapping, none: THREE.NoToneMapping }[Q.get('tm')] ?? THREE.CustomToneMapping;
renderer.toneMappingExposure = L.exposure;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.shadowMap.autoUpdate = false;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(14, 1, 0.1, 80);

function studioEnvironment() {
  const s = new THREE.Scene();
  const geo = new THREE.SphereGeometry(10, 48, 32), pos = geo.attributes.position, col = new Float32Array(pos.count * 3);
  const own = PRESET.studio || {};
  const top = tone([1.03, 1.03, 1.03], own.top || [1.06, 1.02, 0.99]), mid = tone([0.61, 0.61, 0.61], own.mid || [0.68, 0.58, 0.55]), low = tone([0.43, 0.43, 0.43], own.low || [0.58, 0.40, 0.33]);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / 10;
    if (y >= 0) c.copy(mid).lerp(top, Math.pow(y, 0.8)); else c.copy(mid).lerp(low, Math.min(1, -y * 1.8));
    col.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  s.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const box = (w, h, x, y, z, rgb) => {
    const g = (rgb[0] + rgb[1] + rgb[2]) / 3;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: tone([g, g, g], rgb), side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m);
  };
  const k = own.boxes || [1, 1, 1], times = (rgb, f) => rgb.map((v) => v * f);
  box(6, 7, -6, 3, 5, times([1.9, 1.75, 1.65], k[0]));
  box(4, 6, 7, 1.5, 3, times([1.05, 1.05, 1.1], k[1]));
  box(8, 4, 0, 8, 1, times([1.5, 1.45, 1.4], k[2]));
  const pm = new THREE.PMREMGenerator(renderer);
  const tex = pm.fromScene(s, 0.03).texture;
  pm.dispose();
  return tex;
}
scene.environment = studioEnvironment();
scene.environmentIntensity = L.env;

const rig = new THREE.Group(); scene.add(rig);
const CENTER = new THREE.Vector3(0, 0.5, 0);
function lamp(color, intensity, x, y, z) {
  const d = new THREE.DirectionalLight(color, intensity);
  d.position.set(x, y, z).add(CENTER); d.target.position.copy(CENTER); rig.add(d, d.target);
  return d;
}
const lampColor = (hex) => new THREE.Color(1, 1, 1).lerp(new THREE.Color(hex), WARM);
const key = lamp(lampColor(PRESET.lights?.keyColor ?? 0xffe6d2), L.key, -1.05, 2.05, 1.75);
key.castShadow = true;
Object.assign(key.shadow.camera, { left: -0.75, right: 0.75, top: 0.75, bottom: -0.75, near: 0.5, far: 6 });
key.shadow.mapSize.setScalar(SMALL ? 1024 : 2048);
key.shadow.bias = -0.0004; key.shadow.normalBias = P('normalBias', 0.008); key.shadow.radius = P('shadowRadius', SMALL ? 5 : 10);
lamp(lampColor(PRESET.lights?.fillColor ?? 0xf1efff), L.fill, 2.0, 0.45, 1.5);
if (L.rim > 0) lamp(0xfff4ee, L.rim * 0.8, 1.2, 1.1, -2.0);

const SURFACE = [

  [/Body/, { roughness: 0.5, specularIntensity: 0.42, gain: [0.97, 1.2, 1.38], lift: [0.07, 0.040, 0.030], shade: [0.78, 1.0, 1.04] }],

  [/Eye_/, { roughness: 0.18, specularIntensity: 0.6, clearcoat: 0.7, clearcoatRoughness: 0.06, iris: 1, glint: 1 }],
  [/tripo/i, { roughness: 0.46, specularIntensity: 0.3, gain: [0.62, 0.66, 0.58], lift: [0.03, 0.018, 0.012], sheenLine: 1.4 }],

  [/Top|Socks/, { roughness: 0.82, metalness: 0, specularIntensity: 0.25, sheen: 0.04, gain: [0.98, 0.955, 0.955], shade: [0.92, 1.0, 1.02] }],
  [/Shorts/, { roughness: 0.7, metalness: 0, specularIntensity: 0.4, sheen: 0.12 }],
  [/Gold/, { roughness: 0.36, metalness: 0.45 }],
  [/Shoes/, { roughness: 0.58, specularIntensity: 0.38 }],
];
const uniforms = { uAo: { value: L.ao }, uContrast: { value: 1 } };
info.u = { all: uniforms };
function studioMaterial(m, hasAo, geo) {
  if (m.map) m.map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const set = (SURFACE.find(([re]) => re.test(m.name)) || [null, {}])[1];
  const over = Object.entries(PRESET.surfaces || {}).find(([k]) => new RegExp(k, 'i').test(m.name))?.[1] || {};
  const { gain = [1, 1, 1], lift = [0, 0, 0], shade = [1, 1, 1], iris = 0, glint = 0, sheenLine = 0, form = 0,
    edge = [1, 1, 1], edgeK = 0, edgeP = 2, under = [1, 1, 1], underK = 0, underR = [0, 0.9], add = [0, 0, 0],

    wrap = [0, 0, 0], floorTint = [0, 0, 0], shine = 0, spot = 0, seamFix = 0, noseSoft = 0, noseTint = [0, 0, 0], specTint = [1, 1, 1], ...props } = { ...set, ...over };
  geo.computeBoundingBox();
  const mid = geo.boundingBox.getCenter(new THREE.Vector3());
  if ('roughness' in props) m.roughnessMap = null;
  if ('metalness' in props) m.metalnessMap = null;
  if (!m.isMeshPhysicalMaterial) { delete props.specularIntensity; delete props.clearcoat; delete props.clearcoatRoughness; delete props.sheen; }
  Object.assign(m, props);
  m.vertexColors = false;
  const own = {
    uGain: { value: new THREE.Vector3(...gain) }, uLift: { value: new THREE.Vector3(...lift).multiplyScalar(L.skin) },
    uShade: { value: new THREE.Vector3(...shade) }, uForm: { value: form * DEPTH }, uIris: { value: iris }, uGlint: { value: glint }, uLine: { value: sheenLine },

    uEdge: { value: new THREE.Vector3(...edge) }, uEdgeK: { value: edgeK * DEPTH }, uEdgeP: { value: edgeP },
    uUnder: { value: new THREE.Vector3(...under) }, uUnderK: { value: underK * DEPTH }, uUnderR: { value: new THREE.Vector2(...underR) },
    uAdd: { value: new THREE.Vector3(...add) },
    uWrap: { value: new THREE.Vector3(...wrap) }, uFloor: { value: new THREE.Vector3(...floorTint) }, uShine: { value: shine },
    uSpot: { value: spot }, uMid: { value: mid }, uSpecTint: { value: new THREE.Vector3(...specTint) },
    uNose: { value: noseSoft }, uNoseTint: { value: new THREE.Vector3(...noseTint) }, uNoseC: { value: noseSoft ? noseTip(geo) : new THREE.Vector3() },
  };
  info.u[m.name] = own;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms, own);
    if (hasAo) s.vertexShader = 'attribute vec4 aoValue; varying vec2 vAoValue;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vAoValue = aoValue.rg;');
    s.vertexShader = 'varying vec3 vBind;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vBind = position;');
    s.fragmentShader = `uniform float uContrast; varying vec3 vBind; uniform vec3 uSpecTint; uniform vec3 uWrap; uniform vec3 uFloor; uniform float uShine; uniform float uSpot; uniform vec3 uMid; uniform float uNose; uniform vec3 uNoseTint; uniform vec3 uNoseC;\nuniform float uAo; uniform vec3 uGain; uniform vec3 uLift; uniform vec3 uShade; uniform float uIris; uniform float uGlint; uniform float uLine; uniform float uForm; uniform vec3 uEdge; uniform float uEdgeK; uniform float uEdgeP; uniform vec3 uUnder; uniform float uUnderK; uniform vec2 uUnderR; uniform vec3 uAdd;\n${hasAo ? 'varying vec2 vAoValue;\n' : ''}` + s.fragmentShader
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        ${hasAo ? 'float aoF = mix( 1.0, pow( vAoValue.x, 1.5 ), uAo ) * mix( 1.0, vAoValue.y, uForm );' : 'float aoF = 1.0;'}
        vec3 aoC = max( vec3( 0.0 ), 1.0 - ( 1.0 - aoF ) * uShade );
        reflectedLight.indirectDiffuse *= aoC;
        reflectedLight.indirectSpecular *= aoF * aoF;
        reflectedLight.indirectSpecular *= uSpecTint; reflectedLight.directSpecular *= uSpecTint;
        reflectedLight.directDiffuse *= mix( vec3( 1.0 ), aoC, 0.35 );
        reflectedLight.indirectDiffuse += diffuseColor.rgb * uLift * mix( 1.0, aoF, 0.5 );
        reflectedLight.directDiffuse *= uGain;
        reflectedLight.indirectDiffuse *= uGain;

        float irisMask = 1.0 - smoothstep( 0.10, 0.34, dot( diffuseColor.rgb, vec3( 0.333 ) ) );
        float lower = smoothstep( 0.15, -0.40, normal.y );
        reflectedLight.indirectDiffuse += ( diffuseColor.rgb * 2.2 + vec3( 0.004, 0.0012, 0.0 ) ) * vec3( 1.05, 0.62, 0.30 ) * 0.7 * irisMask * uIris * ( 0.5 + 1.5 * lower );

        float line = pow( max( dot( normal, normalize( vec3( -0.28, 0.62, 0.73 ) ) ), 0.0 ), 14.0 );
        reflectedLight.directSpecular += diffuseColor.rgb * vec3( 1.0, 0.78, 0.50 ) * line * uLine * aoF;

        #if NUM_DIR_LIGHTS > 0
        if ( uWrap.r > 0.0 ) {
          vec3 through = vec3( 0.0 );
          for ( int k = 0; k < NUM_DIR_LIGHTS; k ++ ) {
            float nl = dot( geometryNormal, directionalLights[ k ].direction );
            through += ( clamp( ( nl + 0.6 ) / 1.6, 0.0, 1.0 ) - clamp( nl, 0.0, 1.0 ) ) * directionalLights[ k ].color;
          }
          reflectedLight.indirectDiffuse += through * diffuseColor.rgb * RECIPROCAL_PI * uWrap * mix( 1.0, aoF, 0.5 );
        }
        #endif

        reflectedLight.directSpecular += vec3( 1.0, 0.93, 0.91 ) * pow( max( dot( normal, normalize( vec3( -0.32, 0.50, 0.80 ) ) ), 0.0 ), 20.0 ) * uShine * aoF;`)
      .replace('#include <opaque_fragment>', `

        float g1 = smoothstep( 0.9860, 0.9935, dot( normal, normalize( geometryViewDir + vec3( -0.34, 0.40, 0.0 ) ) ) );
        float g2 = smoothstep( 0.9955, 0.9985, dot( normal, normalize( geometryViewDir + vec3( 0.22, -0.26, 0.0 ) ) ) );
        outgoingLight = mix( outgoingLight, vec3( 1.6 ), clamp( g1 + 0.55 * g2, 0.0, 1.0 ) * uGlint );

        float eK = pow( 1.0 - clamp( dot( normal, geometryViewDir ), 0.0, 1.0 ), uEdgeP ) * uEdgeK;
        vec3 wn = normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz );
        float dK = smoothstep( uUnderR.x, uUnderR.y, -wn.y ) * uUnderK;
        outgoingLight *= mix( vec3( 1.0 ), uEdge, clamp( eK, 0.0, 1.0 ) ) * mix( vec3( 1.0 ), uUnder, clamp( dK, 0.0, 1.0 ) );
        outgoingLight += uAdd;

        float nose = uNose > 0.0 ? uNose * ( 1.0 - smoothstep( 0.020, 0.048, distance( vBind, uNoseC ) ) ) : 0.0;
        if ( uFloor.r > 0.0 || nose > 0.0 ) {
          vec3 least = diffuseColor.rgb * mix( uFloor, uNoseTint, nose );
          vec3 gap = outgoingLight - least;
          outgoingLight = 0.5 * ( outgoingLight + least + sqrt( gap * gap + 0.0016 ) );
        }

        if ( uSpot > 0.0 ) {
          vec2 e = vBind.xy - uMid.xy;
          float d1 = 1.0 - smoothstep( 0.0038, 0.0050, length( e - vec2( -0.0075, 0.0080 ) ) );
          float d2 = 1.0 - smoothstep( 0.0017, 0.0027, length( e - vec2( 0.0070, -0.0078 ) ) );
          outgoingLight = mix( outgoingLight, vec3( 1.6 ), clamp( d1 + 0.7 * d2, 0.0, 1.0 ) * uSpot );
        }
        #include <opaque_fragment>`)

      .replace('#include <colorspace_fragment>', `#include <colorspace_fragment>
        if ( uContrast != 1.0 ) {
          vec3 c = clamp( gl_FragColor.rgb, 0.0, 1.0 );
          vec3 lo = 0.6 * pow( c / 0.6, vec3( uContrast ) );
          vec3 hi = 1.0 - 0.4 * pow( ( 1.0 - c ) / 0.4, vec3( uContrast ) );
          gl_FragColor.rgb = mix( lo, hi, step( vec3( 0.6 ), c ) );
        }`);

    if (seamFix) for (const k of ['vertexShader', 'fragmentShader']) {
      const part = k === 'vertexShader' ? 'uv_pars_vertex' : 'uv_pars_fragment';
      s[k] = s[k].replace(`#include <${part}>`, THREE.ShaderChunk[part].replace('varying vec2 vMapUv;', 'centroid varying vec2 vMapUv;'));
    }
  };
  m.customProgramCacheKey = () => `newf6-${hasAo}-${seamFix}`;
  m.needsUpdate = true;
}

function noseTip(geo) {
  const p = geo.attributes.position, best = new THREE.Vector3(0, 0, -Infinity);
  for (let i = 0; i < p.count; i++) if (Math.abs(p.getX(i)) < 0.02 && p.getY(i) > 0.52 && p.getY(i) < 0.585 && p.getZ(i) > best.z) best.fromBufferAttribute(p, i);
  return best.set(best.x, best.y - 0.008, best.z - 0.012);
}

const floor = [];
function contactShadow(model, height, size, res, blur, strength) {
  const rtA = new THREE.WebGLRenderTarget(res, res), rtB = new THREE.WebGLRenderTarget(res, res);
  const cam = new THREE.OrthographicCamera(-size / 2, size / 2, size / 2, -size / 2, 0, height + 0.02);
  cam.position.set(0, -0.02, 0); cam.rotation.x = Math.PI / 2;
  const mat = new THREE.ShaderMaterial({
    uniforms: { uH: { value: height } }, side: THREE.DoubleSide,
    vertexShader: `#include <skinning_pars_vertex>
      #include <morphtarget_pars_vertex>
      varying float vY;
      void main(){
        #include <skinbase_vertex>
        #include <begin_vertex>
        #include <morphtarget_vertex>
        #include <skinning_vertex>
        vec4 w = modelMatrix * vec4(transformed, 1.0); vY = w.y; gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: 'uniform float uH; varying float vY; void main(){ float a = 1.0 - clamp(vY / uH, 0.0, 1.0); gl_FragColor = vec4(a * a); }',
  });
  const only = new THREE.Scene(), keep = model.parent;
  only.add(model); only.overrideMaterial = mat;
  renderer.setClearColor(0x000000, 0);
  renderer.setRenderTarget(rtA); renderer.clear(); renderer.render(only, cam);
  keep.add(model);
  const h = new THREE.ShaderMaterial(HorizontalBlurShader), v = new THREE.ShaderMaterial(VerticalBlurShader), quad = new FullScreenQuad(h);
  for (const k of [1, 0.55, 0.25]) {
    quad.material = h; h.uniforms.tDiffuse.value = rtA.texture; h.uniforms.h.value = (blur * k) / res;
    renderer.setRenderTarget(rtB); quad.render(renderer);
    quad.material = v; v.uniforms.tDiffuse.value = rtB.texture; v.uniforms.v.value = (blur * k) / res;
    renderer.setRenderTarget(rtA); quad.render(renderer);
  }
  renderer.setRenderTarget(null); renderer.setClearColor(BG, 1);
  rtB.dispose(); h.dispose(); v.dispose(); quad.dispose(); mat.dispose();
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.ShaderMaterial({
    uniforms: { t: { value: rtA.texture }, uS: { value: strength * L.shadow } }, transparent: true, depthWrite: false,
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: 'uniform sampler2D t; uniform float uS; varying vec2 vUv; void main(){ float a = texture2D(t, vec2(vUv.x, 1.0 - vUv.y)).r; gl_FragColor = vec4(0.30, 0.23, 0.22, clamp(a * uS, 0.0, 0.85)); }',
  }));
  plane.rotation.x = -Math.PI / 2; plane.position.y = 0.0005; plane.renderOrder = 1;
  scene.add(plane);
  floor.push({ plane, rt: rtA });
}

const holder = new THREE.Group();
let model = null, mixer = null, idle = null, faceY = 0.8, pose = Q.get('pose') === 't' ? 't' : 'idle';
const size = { box: new THREE.Box3(), h: 1, w: 0.85 };
function skinnedBox() {
  holder.updateMatrixWorld(true);
  const box = new THREE.Box3(), v = new THREE.Vector3();
  model.traverse((o) => {
    if (!o.isMesh) return;
    if (o.isSkinnedMesh) o.skeleton.update();
    const p = o.geometry.attributes.position;
    for (let i = 0; i < p.count; i += 1) { o.getVertexPosition(i, v); box.expandByPoint(v.applyMatrix4(o.matrixWorld)); }
  });
  return box;
}
let unit = 1;
function setPose(name) {
  pose = name === 't' || !idle ? 't' : 'idle';
  mixer?.stopAllAction();
  if (pose === 'idle') { mixer.clipAction(idle).reset().play(); mixer.setTime(0); }
  model.position.set(0, 0, 0); model.scale.setScalar(unit);
  const raw = skinnedBox();
  model.position.set(-(raw.min.x + raw.max.x) / 2, -raw.min.y, -(raw.min.z + raw.max.z) / 2);
  size.box.copy(skinnedBox()); size.h = size.box.max.y; size.w = size.box.max.x - size.box.min.x;
  const eyes = new THREE.Box3(), v = new THREE.Vector3();
  model.traverse((o) => { if (o.isMesh && /Eye_/.test(o.material.name)) for (let i = 0; i < o.geometry.attributes.position.count; i++) { o.getVertexPosition(i, v); eyes.expandByPoint(v.applyMatrix4(o.matrixWorld)); } });
  faceY = eyes.isEmpty() ? size.h * 0.815 : (eyes.min.y + eyes.max.y) / 2;
  for (const f of floor.splice(0)) { scene.remove(f.plane); f.plane.geometry.dispose(); f.plane.material.dispose(); f.rt.dispose(); }
  contactShadow(model, 0.035, 1.6, 512, 2.0, 1.0);
  contactShadow(model, 0.5, 1.6, 256, 5.0, 0.45);
  renderer.shadowMap.needsUpdate = true;
  Object.assign(info, { pose, height: size.h, width: size.w });
  for (const b of document.querySelectorAll('#poses button')) b.setAttribute('aria-pressed', String(b.dataset.pose === pose));
}

const view = { az: num('az', 0), el: num('el', 3), zoom: num('zoom', 1), face: Q.has('face') };

const panel = document.getElementById('looks');
function headRoom() { return matchMedia('(max-width: 600px)').matches ? panel.offsetTop + panel.offsetHeight + 8 : 70; }
function place(W, H, fit) {
  const top = fit ? fit.top : (SHOT ? H * 0.04 : headRoom()), bottom = fit ? fit.bottom : (SHOT ? H * 0.96 : H - 130);
  const usable = Math.max(100, bottom - top);
  const radius = Math.hypot(size.w, size.box.max.z - size.box.min.z) / 2;
  const wide = fit ? 0 : Math.max(size.w, radius * 1.6);
  let s = Math.max(size.h / usable, wide / (W * 0.95));
  let ty = size.h / 2 + ((top + bottom) / 2 - H / 2) * s;
  if (view.face) { s = Math.max(0.40 / usable, 0.40 / W); ty = faceY + 0.01 + ((top + bottom) / 2 - H / 2) * s; }
  s /= view.zoom;
  if (view.zoom !== 1) ty = (view.face ? faceY : size.h / 2) + ((top + bottom) / 2 - H / 2) * s + (view.pan || 0);
  const dist = (H * s / 2) / Math.tan(rad(camera.fov / 2));
  const a = rad(view.az), e = rad(view.el);
  camera.aspect = W / H;
  camera.position.set(dist * Math.cos(e) * Math.sin(a), ty + dist * Math.sin(e), dist * Math.cos(e) * Math.cos(a));
  camera.lookAt(0, ty, 0);
  camera.updateProjectionMatrix();
  if (rig.rotation.y !== a) { rig.rotation.y = a; renderer.shadowMap.needsUpdate = true; }
}
let queued = false;
function draw() {
  if (queued || !info.ready) return; queued = true;
  requestAnimationFrame(() => { queued = false; paint(); });
}
function paint() {
  const W = app.clientWidth, H = app.clientHeight;
  if (canvas.width !== Math.floor(W * renderer.getPixelRatio()) || canvas.height !== Math.floor(H * renderer.getPixelRatio())) renderer.setSize(W, H, false);
  place(W, H);
  renderer.render(scene, camera);
}
function buttons() {
  for (const b of document.querySelectorAll('#views button')) {
    const on = b.dataset.face ? view.face : !view.face && Math.abs(((view.az - Number(b.dataset.az)) % 360 + 360) % 360) < 0.5;
    b.setAttribute('aria-pressed', String(on));
  }
}
document.getElementById('views').addEventListener('click', (ev) => {
  const b = ev.target.closest('button'); if (!b) return;
  if (b.dataset.face) { view.face = true; view.az = 0; } else { view.face = false; view.az = Number(b.dataset.az); }
  view.el = 3; view.zoom = 1; view.pan = 0; buttons(); draw();
});
document.getElementById('poses').addEventListener('click', (ev) => {
  const b = ev.target.closest('button'); if (!b || !model) return;
  setPose(b.dataset.pose); draw();
});

for (const b of document.querySelectorAll('#looks button[data-look]')) b.setAttribute('aria-pressed', String(b.dataset.look === PRESET_NAME));
document.getElementById('looks').addEventListener('click', (ev) => {
  const b = ev.target.closest('button[data-look]'); if (!b) return;
  const next = new URLSearchParams(location.search);
  if (b.dataset.look === 'user-c-v1') next.delete('preset'); else next.set('preset', b.dataset.look);
  for (const [k, v] of [['az', view.az], ['el', view.el], ['zoom', view.zoom]]) next.set(k, String(Math.round(v * 100) / 100));
  if (view.face) next.set('face', ''); else next.delete('face');
  next.set('pose', pose);
  if (contrast !== baseContrast) next.set('contrast', String(contrast)); else next.delete('contrast');
  location.search = next.toString();
});

const slider = document.getElementById('contrast'), shown = document.getElementById('contrastValue'), reset = document.getElementById('contrastReset');
const baseContrast = Number(PRESET.contrast) || 0;
let contrast = baseContrast;
function setContrast(v) {
  contrast = clamp(Math.round(v) || 0, -30, 30);
  slider.value = String(contrast); shown.textContent = contrast > 0 ? `+${contrast}` : String(contrast); reset.disabled = contrast === baseContrast;
  uniforms.uContrast.value = 1 + contrast / 100;
  info.contrast = contrast; draw();
}
slider.addEventListener('input', () => setContrast(Number(slider.value)));
reset.addEventListener('click', () => setContrast(baseContrast));
setContrast(num('contrast', baseContrast));
const pointers = new Map(); let pinch = 0, lastTap = 0;
canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); pinch = 0;
  if (pointers.size === 1 && e.timeStamp - lastTap < 300) { Object.assign(view, { az: 0, el: 3, zoom: 1, pan: 0, face: false }); buttons(); draw(); }
  lastTap = e.timeStamp;
});
canvas.addEventListener('pointermove', (e) => {
  const p = pointers.get(e.pointerId); if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
  if (pointers.size === 1) { view.az -= dx * 0.5; view.el = clamp(view.el + dy * 0.2, -5, 35); }
  else {
    const [a, b] = [...pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
    if (pinch) view.zoom = clamp(view.zoom * d / pinch, 0.7, 3);
    pinch = d; view.pan = clamp((view.pan || 0) + dy * 0.0008, -0.45, 0.45);
  }
  buttons(); draw();
});
for (const t of ['pointerup', 'pointercancel']) canvas.addEventListener(t, (e) => { pointers.delete(e.pointerId); pinch = 0; });
canvas.addEventListener('wheel', (e) => { e.preventDefault(); view.zoom = clamp(view.zoom * Math.exp(-e.deltaY * 0.001), 0.7, 3); draw(); }, { passive: false });
new ResizeObserver(draw).observe(app);

try {
  let cfg = await (await fetch('assets/newf/model.json', { cache: 'no-store' })).json();
  if (Q.has('model')) cfg = { file: Q.get('model'), label: Q.get('model') };
  if (!/^[\w.\-]+\.glb$/.test(cfg.file)) throw new Error('bad model name');
  document.getElementById('model').textContent = `Model: ${cfg.label}`;
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(`assets/newf/${cfg.file}`);
  model = new THREE.Group(); model.add(gltf.scene);
  let meshes = 0, tris = 0;
  const done = new Set();
  model.traverse((o) => {
    if (!o.isMesh) return;
    const g = o.geometry;
    if (g.attributes.color) { g.setAttribute('aoValue', g.attributes.color); g.deleteAttribute('color'); }
    if (!done.has(o.material)) { done.add(o.material); studioMaterial(o.material, !!g.attributes.aoValue, g); }
    o.castShadow = o.receiveShadow = true; o.frustumCulled = false;
    meshes++; tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
  });
  holder.add(model); scene.add(holder);
  idle = gltf.animations[0] || null;
  mixer = idle ? new THREE.AnimationMixer(gltf.scene) : null;
  if (!idle) document.getElementById('poses').hidden = true;
  const rest = skinnedBox(); unit = 1 / (rest.max.y - rest.min.y);
  setPose(pose);
  Object.assign(info, { meshes, tris, model: cfg.file, lights: L, materials: [...done].map((m) => m.name) });
  loading.hidden = true;
  info.ready = true;
  buttons(); paint();
} catch (err) {
  info.errors.push(String(err.message || err));
  loading.textContent = 'Could not load the character. Check the connection and reload.';
}

info.view = (v) => { Object.assign(view, { az: 0, el: 3, zoom: 1, pan: 0, face: false }, v); buttons(); paint(); };
info.setPose = (p) => { setPose(p); paint(); };
info.picture = (W, H, v = {}, fit = null) => {
  const pr = renderer.getPixelRatio();
  Object.assign(view, { az: 0, el: 3, zoom: 1, pan: 0, face: false }, v);
  renderer.setPixelRatio(1); renderer.setSize(W, H, false);
  place(W, H, fit || { top: H * 0.05, bottom: H * 0.95 });
  renderer.render(scene, camera);
  const url = canvas.toDataURL('image/png');
  renderer.setPixelRatio(pr); renderer.setSize(app.clientWidth, app.clientHeight, false); paint();
  return url;
};
info.floor = floor; info.renderer = renderer; info.scene = scene; info.camera = camera; info.lamps = { key, rig };

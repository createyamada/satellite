import * as THREE from 'three';
import { createSatellites } from './satellites.js';
import { OrbitControls } from 'three/addons/OrbitControls.js';
import { observatory } from './observatory.js';
import { appendTrail } from './simulation-utils.mjs';

const SCALE = 1e-6; // heliocentric km
const TAU = Math.PI * 2;
// Radii are deliberately enlarged; orbital distances use JPL DE421.
const planets = [
  ['太陽','SUN',18,'sun',7.25,25.4,0xffd09a,'太陽系を照らす恒星。表面の模様と柔らかな光の輪。'],
  ['水星','MERCURY',2.4,'mercury',0.03,58.6,0xb9aea3,'無数のクレーターが刻まれた、太陽に最も近い惑星。'],
  ['金星','VENUS',5.8,'venus_atmosphere',177.4,243,0xeac894,'厚い雲が地表を覆う惑星。ゆっくりと逆向きに自転します。'],
  ['地球','EARTH',6,'earth_daymap',23.44,0.997,0x74ace3,'衛星の点にマウスを合わせると、位置や速度を確認できます。'],
  ['火星','MARS',3.2,'mars',25.19,1.026,0xd98d68,'赤い大地と極冠を持つ、地球の外側を巡る惑星。'],
  ['木星','JUPITER',14,'jupiter',3.13,0.414,0xd9b591,'流れる雲の縞と大赤斑。太陽系で最大の惑星。'],
  ['土星','SATURN',12,'saturn',26.73,0.444,0xd6c199,'氷の粒からなる広大な環が、淡い雲の惑星を囲みます。'],
  ['天王星','URANUS',9,'uranus',97.77,0.718,0x9adbdc,'横倒しに近い地軸を持つ、淡い青緑色の氷巨星。'],
  ['海王星','NEPTUNE',8.7,'neptune',28.32,0.671,0x668fd4,'遠い太陽に照らされる氷巨星。雲の帯が大気を巡ります。']
];
const $ = id => document.getElementById(id);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x02040a);
const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.05, 50000);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
$('viewport').appendChild(renderer.domElement);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.enablePan = false;
controls.maxDistance = 14000;
scene.add(new THREE.AmbientLight(0xb8cee8, 0.045));
// Constant attenuation is an exposure aid across exaggerated solar-system scales.
// The source itself follows the simulated Sun, preserving the day/night direction.
const sunlight = new THREE.PointLight(0xfff4e6, 2.6, 0, 0);
scene.add(sunlight);

const loader = new THREE.TextureLoader();
const warnings = [];
async function texture(file, color = true) {
  try {
    const map = await loader.loadAsync(`./textures/${file}`);
    map.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return map;
  } catch {
    warnings.push(file);
    return null;
  }
}
const maps = await Promise.all(planets.map(p => texture(`${p[3]}.jpg`)));
const [cloudMap, specularMap, ringMap] = await Promise.all([
  texture('earth_clouds.jpg', false), texture('earth_specular_2048.jpg'), texture('saturn_ring.png')
]);
// Deferred scripts have run by DOMContentLoaded even if texture reads finish early.
if (document.readyState === 'loading') await new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
const sim = await window.simReady;
sim._init_simulation();
if (sim._get_count() !== planets.length) throw new Error('天体数と描画設定が一致しません');

const sphere = new THREE.SphereGeometry(1, 96, 64);
const bodies = [];
const trails = [];
const atmospheres = [];
function atmosphere(parent, radius, color, strength = 0.5) {
  const material = new THREE.ShaderMaterial({
    uniforms: { sun: { value: sunlight.position }, tint: { value: new THREE.Color(color) }, strength: { value: strength } },
    vertexShader: `varying vec3 worldPosition; varying vec3 worldNormal;
      void main(){ vec4 w=modelMatrix*vec4(position,1.);worldPosition=w.xyz;
      worldNormal=normalize(mat3(modelMatrix)*normal);gl_Position=projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `uniform vec3 sun;uniform vec3 tint;uniform float strength;
      varying vec3 worldPosition;varying vec3 worldNormal;
      void main(){vec3 n=normalize(worldNormal);vec3 view=normalize(cameraPosition-worldPosition);
      float rim=pow(1.-abs(dot(n,view)),3.);
      float day=smoothstep(-.2,.45,dot(n,normalize(sun-worldPosition)));
      gl_FragColor=vec4(tint,rim*day*strength);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  });
  const mesh = new THREE.Mesh(sphere, material);
  mesh.scale.setScalar(radius * 1.025);
  parent.add(mesh);
  atmospheres.push(mesh);
}
for (let i = 0; i < planets.length; i++) {
  const [, , radius, , tilt, , color] = planets[i];
  const root = new THREE.Group();
  const axis = new THREE.Group();
  axis.rotation.z = THREE.MathUtils.degToRad(tilt);
  root.add(axis);
  scene.add(root);
  const material = i === 0
    ? new THREE.MeshBasicMaterial({ map: maps[i], color: maps[i] ? 0xffffff : color })
    : new THREE.MeshPhongMaterial({ map: maps[i], color: maps[i] ? 0xffffff : color,
      shininess: i === 3 ? 28 : 3, specular: i === 3 ? 0x8899aa : 0x080808,
      specularMap: i === 3 ? specularMap : null });
  const surface = new THREE.Mesh(sphere, material);
  surface.scale.setScalar(radius);
  axis.add(surface);
  let clouds;
  if (i === 3) {
    if (cloudMap) {
      clouds = new THREE.Mesh(sphere, new THREE.MeshPhongMaterial({
        color: 0xffffff, alphaMap: cloudMap, transparent: true, opacity: 0.85,
        depthWrite: false, shininess: 2
      }));
      clouds.scale.setScalar(radius * 1.009);
      axis.add(clouds);
    }
    atmosphere(root, radius, 0x4b9eff, 0.8);
  } else if ([2, 5, 6, 7, 8].includes(i)) atmosphere(root, radius, color, 0.27);
  if (i === 6) {
    const geometry = new THREE.RingGeometry(radius * 1.24, radius * 2.32, 192);
    const positions = geometry.attributes.position;
    const uv = geometry.attributes.uv;
    for (let j = 0; j < positions.count; j++) {
      const r = Math.hypot(positions.getX(j), positions.getY(j));
      uv.setXY(j, (r / radius - 1.24) / (2.32 - 1.24), 0.5);
    }
    const ring = new THREE.Mesh(geometry, new THREE.MeshPhongMaterial({
      map: ringMap, color: ringMap ? 0xffffff : 0xb8a58b, transparent: true,
      opacity: 0.9, side: THREE.DoubleSide, depthWrite: false, shininess: 0
    }));
    ring.rotation.x = -Math.PI / 2;
    axis.add(ring);
  }
  bodies.push({ root, surface, clouds });
  const positions = new Float32Array(2048 * 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setDrawRange(0, 0);
  const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.3 }));
  line.frustumCulled = false; // Dynamic points can leave a previously computed bound.
  scene.add(line);
  trails.push({ positions, geometry, line, count: 0 });
}
// A radial sprite adds a modest corona without a postprocessing dependency.
const glowCanvas = document.createElement('canvas');
glowCanvas.width = glowCanvas.height = 128;
const ctx = glowCanvas.getContext('2d');
const gradient = ctx.createRadialGradient(64, 64, 15, 64, 64, 64);
gradient.addColorStop(0, '#fff4c988');gradient.addColorStop(0.4, '#ffbd4822');gradient.addColorStop(1, '#ff8a0000');
ctx.fillStyle = gradient;ctx.fillRect(0, 0, 128, 128);
const corona = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(glowCanvas), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
corona.scale.set(100, 100, 1);bodies[0].root.add(corona);

// Deterministic, sparse background stars (illustrative, not a catalog).
let seed = 12345;
const random = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
const stars = new Float32Array(2200 * 3);
for (let i = 0; i < stars.length; i += 3) {
  const y = random() * 2 - 1, angle = random() * TAU, r = Math.sqrt(1 - y * y);
  stars.set([r * Math.cos(angle) * 20000, y * 20000, r * Math.sin(angle) * 20000], i);
}
const starGeometry = new THREE.BufferGeometry();starGeometry.setAttribute('position', new THREE.BufferAttribute(stars, 3));
scene.add(new THREE.Points(starGeometry, new THREE.PointsMaterial({ color: 0xa3b8cc, size: 1.2, sizeAttenuation: false, transparent: true, opacity: 0.65 })));

// Sample gravity on the GPU. Grid lines use world coordinates so they stay
// aligned when the mesh follows the camera target.
const gridGeometry = new THREE.PlaneGeometry(1, 1, 256, 256);
gridGeometry.rotateX(-Math.PI / 2);
const massPointer = sim._get_masses();
const masses = sim.HEAPF64.slice(massPointer / 8, massPointer / 8 + planets.length);
const sources = bodies.map((_, i) => new THREE.Vector3(0, 0, 22000 * masses[i] / masses[0]));
const grid = new THREE.Mesh(gridGeometry, new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.DoubleSide,
  uniforms: {
    sources: { value: sources },
    span: { value: 10000 },
    spacing: { value: 25 },
    lift: { value: 0 }
  },
  vertexShader: `
    uniform vec3 sources[9];
    uniform float span, lift;
    varying vec2 worldXZ, localXZ;
    void main() {
      localXZ = position.xz;
      worldXZ = localXZ * span + modelMatrix[3].xz;
      float height = lift - 10.0;
      for (int i = 0; i < 9; i++) {
        vec2 delta = worldXZ - sources[i].xy;
        height -= sources[i].z * inversesqrt(dot(delta, delta) + 900.0);
      }
      gl_Position = projectionMatrix * viewMatrix * vec4(worldXZ.x, height, worldXZ.y, 1.0);
    }`,
  fragmentShader: `
    uniform float spacing;
    varying vec2 worldXZ, localXZ;
    float lines(vec2 coord) {
      vec2 width = max(fwidth(coord), vec2(0.00001));
      vec2 dist = abs(fract(coord + 0.5) - 0.5) / width;
      vec2 ink = (1.0 - smoothstep(vec2(0.0), vec2(1.0), dist))
               * (1.0 - smoothstep(vec2(0.25), vec2(0.55), width));
      return max(ink.x, ink.y);
    }
    void main() {
      vec2 cell = worldXZ / spacing;
      float alpha = 0.34 * lines(cell) + 0.27 * lines(cell / 5.0);
      alpha *= 1.0 - smoothstep(0.40, 0.50, max(abs(localXZ.x), abs(localXZ.y)));
      gl_FragColor = vec4(0.32, 0.69, 0.96, alpha);
    }`
}));
grid.visible = false;
grid.frustumCulled = false;
scene.add(grid);

function updateGrid() {
  const distance = controls.getDistance();
  const uniforms = grid.material.uniforms;
  grid.position.copy(controls.target);
  uniforms.span.value = Math.min(12500, distance * 8);
  uniforms.spacing.value = Math.min(25, 2 ** Math.floor(Math.log2(distance / 12)));
  let depth = 0;
  sources.forEach((source, i) => {
    const { x, z } = bodies[i].root.position;
    source.set(x, z, source.z);
    depth += source.z / Math.hypot(grid.position.x - x, grid.position.z - z, 30);
  });
  // Keep the local surface in view when inspecting a planet up close.
  uniforms.lift.value = Math.max(0, depth + 10 - distance * 0.24);
}
const moon = new THREE.Mesh(sphere, new THREE.MeshPhongMaterial({color:0xbcb9b3,shininess:1}));
moon.scale.setScalar(1.635);
scene.add(moon);
const satellites = createSatellites(bodies[3], planets[3][2], renderer.domElement,
  camera, [...bodies.map(body => body.surface),moon]);
let selected = 3;
let snapshot;
function showEphemeris() {
  if (!snapshot) return;
  const xyz = snapshot.planets[selected];
  const label = selected >= 4 ? '惑星系重心' : '天体中心';
  $('ephemeris').textContent = snapshot.ephemeris + ' · 太陽中心 黄道J2000' +
    (selected > 0 ? '\n太陽距離 '+(Math.hypot(...xyz)/149597870.7).toFixed(6)+' au（'+label+'）' : '');
}
let sampled = -Infinity;
function resetTrails() {
  sampled = -Infinity;
  for (const trail of trails) {
    trail.count = 0;
    trail.geometry.setDrawRange(0,0);
  }
}
function applyState(data, site) {
  snapshot = data;
  showEphemeris();
  const sample = data.ms-sampled >= 21600000;
  for (const [i,[x,y,z]] of data.planets.entries()) {
    const body = bodies[i];
    body.root.position.set(x,z,-y).multiplyScalar(SCALE);
    if (i !== 3) body.surface.rotation.y = (data.ms / 86400000 / planets[i][5] % 1) * TAU;
    if (sample && i) {
      const trail = trails[i];
      appendTrail(trail,...body.root.position.toArray());
      trail.geometry.attributes.position.needsUpdate = true;
      trail.geometry.setDrawRange(0,trail.count);
    }
  }
  if (sample) sampled = data.ms;
  const [x,y,z] = data.moon;
  // Compress the lunar orbit relative to the enlarged globe, preserving direction.
  moon.position.set(x,z,-y).multiplyScalar(14/384400).add(bodies[3].root.position);
  moon.lookAt(bodies[3].root.position);
  $('elapsed').textContent = '地球〜月 '+Math.round(Math.hypot(x,y,z)).toLocaleString('ja-JP')+' km';
  sunlight.position.copy(bodies[0].root.position);
  satellites.render(data,site);
}
const clock = observatory(applyState,resetTrails);
await clock.sample();
const lastTarget = new THREE.Vector3();
const offset = new THREE.Vector3();
function focus(index) {
  selected = index;
  showEphemeris();
  $('tracking').hidden = index !== 3 || !$('satellites').checked;
  const target = index < 0 ? bodies[0].root.position : bodies[index].root.position;
  controls.target.copy(target);lastTarget.copy(target);
  const radius = index < 0 ? 1800 : planets[index][2];
  // View the illuminated hemisphere at a three-quarter angle.
  offset.set(-3.6, 1.35, 4.5).multiplyScalar(radius);
  if (index > 0) {
    const direction = sunlight.position.clone().sub(target);
    offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(direction.z, -direction.x));
  } else if (index < 0) {
    offset.set(0, 1, 0.35).setLength(12500 / Math.min(1, camera.aspect));
  }
  controls.maxDistance = Math.max(14000, offset.length());
  camera.position.copy(target).add(offset);
  controls.minDistance = index < 0 ? 30 : radius * (index === 6 ? 2.8 : 1.3);
  controls.update();
  $('planet-en').textContent = index < 0 ? 'SOLAR SYSTEM' : planets[index][1];
  $('planet-name').textContent = index < 0 ? '太陽系' : planets[index][0];
  $('planet-description').textContent = index < 0 ? '太陽と8つの惑星。JPLの天体暦に基づく位置。' : planets[index][7];
}
$('focus').replaceChildren(new Option('太陽系 全体', '-1'), ...planets.map((p, i) => new Option(p[0], String(i))));
$('focus').value = '3';
$('focus').addEventListener('change', event => focus(Number(event.target.value)));
$('overhead').onclick = () => {
  const direction = satellites.direction();
  if (!direction) return;
  const tangent = new THREE.Vector3().crossVectors(direction, camera.up);
  if (tangent.lengthSq() < 1e-6) tangent.set(1,0,0);
  camera.position.copy(controls.target).addScaledVector(direction,17)
    .addScaledVector(tangent.normalize(),5);
  controls.update();
};
$('satellites').onchange = () => {
  $('tracking').hidden = selected !== 3 || !$('satellites').checked;
};
$('trails').onchange = () => { trails.forEach(t => t.line.visible = $('trails').checked); };
$('grid').onchange = () => { grid.visible = $('grid').checked; };
$('reset').onclick = () => {
  $('live').click();
  focus(selected);
};
for (const id of ['focus', 'pause', 'reset', 'speed']) $(id).disabled = false;
focus(3);
$('status').textContent = warnings.length ? `一部の画像を読み込めませんでした (${warnings.join(', ')})。簡易表示で続行します。` : '';
renderer.domElement.addEventListener('webglcontextlost', event => {
  event.preventDefault();renderer.setAnimationLoop(null);window.showAppError(new Error('WebGLコンテキストが失われました'));
});
renderer.setAnimationLoop(now => {
  clock.tick(now);
  satellites.update();
  const target = bodies[selected < 0 ? 0 : selected].root.position;
  camera.position.add(offset.copy(target).sub(lastTarget));
  controls.target.copy(target);lastTarget.copy(target);
  controls.update();
  if (grid.visible) updateGrid();
  renderer.render(scene, camera);
  satellites.hover();
});
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));renderer.setSize(innerWidth, innerHeight);
});

import * as THREE from 'three';

const $ = id => document.getElementById(id);
const vector = ([x,y,z]) => new THREE.Vector3(x,z,-y);
const radians = THREE.MathUtils.degToRad;
const modes = {checking:'確認中', github:'GitHub同期', cached:'保存済み',
  direct:'直接取得', fallback:'更新失敗・前回値', missing:'未取得'};
const updated = row => (row.provider || 'CelesTrak')+' · '+modes[row.update?.mode || 'cached'];

function line(parent, color, opacity) {
  const path = new THREE.Line(new THREE.BufferGeometry(),
    new THREE.LineBasicMaterial({ color, transparent:true, opacity, depthWrite:false }));
  parent.add(path);
  return path;
}

function draw(path, points) {
  if (path.geometry.attributes.position?.count !== points.length) {
    path.geometry.dispose();
    path.geometry = new THREE.BufferGeometry();
  }
  path.geometry.setFromPoints(points);
  path.geometry.computeBoundingSphere();
}

export function createSatellites(earth, radius, canvas, camera, occluders) {
  // Orientation maps ITRS -> ecliptic J2000. Both bases use (x,z,-y) in Three.
  const axis = earth.surface.parent;
  const basis = new THREE.Matrix4().makeRotationX(-Math.PI/2);
  const inverse = basis.clone().transpose();
  const group = new THREE.Group();
  const fixed = new THREE.Group();
  axis.add(fixed);
  earth.root.add(group);
  const scale = radius / 6371;
  const marker = (parent, size, color) => {
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(size,16,10),
      new THREE.MeshBasicMaterial({color,toneMapped:false}));
    parent.add(mesh);
    return mesh;
  };
  const fleet = new Map();
  const tip = $('sat-tip');
  const panel = document.querySelector('.panel');
  const ray = new THREE.Raycaster();
  const world = new THREE.Vector3();
  const screen = new THREE.Vector3();
  let pointer = null;
  let lastInfo = null;
  function clearHover() {
    pointer = null;
    tip.hidden = true;
  }
  canvas.addEventListener('pointermove', event => {
    if (event.buttons || event.pointerType === 'touch') return clearHover();
    pointer = { x:event.clientX, y:event.clientY };
  });
  for (const event of ['pointerleave','pointerdown','pointercancel']) {
    canvas.addEventListener(event,clearHover);
  }
  window.addEventListener('blur',clearHover);

  // Re-evaluate even for a stationary pointer as both camera and markers move.
  function hover() {
    if (!pointer || !current || !group.visible) {
      tip.hidden = true;
      return;
    }
    const rect = canvas.getBoundingClientRect();
    let hit = null;
    let closest = Infinity;
    for (const [id, mesh] of fleet) {
      if (!mesh.visible) continue;
      world.setFromMatrixPosition(mesh.matrixWorld);
      screen.copy(world).project(camera);
      if (screen.z < -1 || screen.z > 1) continue;
      const x = rect.left + (screen.x+1)*rect.width/2;
      const y = rect.top + (1-screen.y)*rect.height/2;
      const distance = Math.hypot(pointer.x-x,pointer.y-y);
      const depth = -screen.copy(world).applyMatrix4(camera.matrixWorldInverse).z;
      const size = mesh.geometry.parameters.radius*mesh.scale.x;
      const pixels = size*rect.height*camera.projectionMatrix.elements[5]/(2*depth);
      if (pixels < .5 || distance > Math.max(9,pixels+2) || distance >= closest) continue;
      // Check the marker itself, not the expanded pointer target, against opaque bodies.
      ray.set(camera.position,screen.subVectors(world,camera.position).normalize());
      ray.far = world.distanceTo(camera.position)-size;
      if (ray.intersectObjects(occluders,false).length) continue;
      closest = distance;
      hit = id;
    }
    tip.hidden = !hit;
    if (!hit) return;
    const info = current.satellites[hit];
    if (info !== lastInfo) {
      lastInfo = info;
      tip.querySelector('strong').textContent = info.name+' · NORAD '+hit;
      tip.querySelector('div').textContent = [
        '緯度 '+info.lat.toFixed(3)+'°　経度 '+info.lon.toFixed(3)+'°',
        '高度 '+info.alt.toFixed(1)+' km　速度 '+info.speed.toFixed(3)+' km/s',
        info.light+' · '+info.source+' / '+(info.numeric?'DOP853':'SGP4'),
        Math.abs(info.age)>3 ? '元期から3日超 · 予測精度低下' : ''
      ].filter(Boolean).join('\n');
      tip.querySelector('small').textContent = new Date(current.ms).toISOString().slice(0,19).replace('T',' ')+' UTC';
    }
    const w = tip.offsetWidth, h = tip.offsetHeight;
    const bounds = panel.getBoundingClientRect();
    let top = Math.min(innerHeight-h-8,pointer.y+16);
    if (pointer.y < bounds.top && top+h > bounds.top) top = pointer.y-h-16;
    const right = top+h > bounds.top && top < bounds.bottom && pointer.x < bounds.left
      ? bounds.left : innerWidth;
    const left = pointer.x+w+24 > right ? pointer.x-w-16 : pointer.x+16;
    tip.style.left = Math.max(8,Math.min(innerWidth-w-8,left))+'px';
    tip.style.top = Math.max(8,top)+'px';
  }
  const station = marker(fixed, .07, 0xffd577);
  const orbit = line(group, 0x70daff, .68);
  const ground = line(fixed, 0x7ffff0, .95);
  const ring = line(fixed, 0xffb15b, 1);
  const link = line(group, 0x88ff98, .85);
  const beam = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({
    color:0xffaa44, transparent:true, opacity:.23, side:THREE.DoubleSide, depthWrite:false
  }));
  group.add(beam);
  let current = null;
  function render(data, site) {
    current = data;
    const rotation = new THREE.Matrix4().set(...data.orientation.flatMap(row => [...row,0]),0,0,0,1);
    axis.setRotationFromMatrix(rotation.premultiply(basis).multiply(inverse));
    earth.surface.rotation.y = 0;
    if (earth.clouds) earth.clouds.rotation.y = -(data.ms/86400000 % 25)*2*Math.PI/25;
    const keys = Object.keys(data.satellites);
    $('updates').textContent = Object.values(data.satellites).map(row =>
      row.name+'　'+updated(row)+'\n取得 '+row.fetched.slice(0,19)+' UTC'
    ).join('\n');
    if (keys.join() !== $('track').dataset.ids) {
      $('track').replaceChildren(...keys.map(id => new Option(data.satellites[id].name+' · '+id,id)));
      $('track').dataset.ids = keys.join();
    }
    $('track').value = data.target || '';
    const sat = data.satellites[data.target];
    $('feed').textContent = keys.length + ' 機 · ' + (sat?.source || 'データなし') +
      (sat?.numeric ? ' / DOP853' : ' / SGP4') + (sat ? '\n'+updated(sat) : '');
    for (const mesh of fleet.values()) mesh.visible = false;
    for (const [id, row] of Object.entries(data.satellites)) {
      if (!row.xyz) continue;
      if (!fleet.has(id)) fleet.set(id,marker(group, .063, 0xaac9f7));
      const mesh = fleet.get(id);
      mesh.visible = true;
      mesh.position.copy(vector(row.xyz)).multiplyScalar(scale);
      mesh.scale.setScalar(id === data.target ? 1.25 : 1);
      mesh.material.color.setHex(id === data.target ? 0xffc055 : 0xaac9f7);
    }
    const a = radians(+site.lat), b = radians(+site.lon);
    station.position.set(Math.cos(a)*Math.cos(b), Math.sin(a), -Math.cos(a)*Math.sin(b))
      .multiplyScalar(radius*1.01);
    const d = data.detail;
    $('overhead').disabled = !d;
    if (!d) {
      $('telemetry').textContent = sat ? '位置計算不可（元期±14日以内の日時を指定）\n元期 '+sat.epoch : '軌道要素なし';
      return;
    }
    if (d.path) {
      draw(orbit,d.path.orbit.map(p => vector(p).multiplyScalar(scale)));
      draw(ground,d.path.ground.map(p => vector(p).normalize().multiplyScalar(radius*1.012)));
    }
    const rim = d.ring.map(p => vector(p).multiplyScalar(radius*1.013));
    draw(ring,rim);
    const apex = fleet.get(data.target).position;
    const edge = rim.map(p => p.clone().applyQuaternion(axis.quaternion));
    draw(beam,edge.slice(1).flatMap((p,i) => [apex, edge[i], p]));
    draw(link,[apex,station.position.clone().applyQuaternion(axis.quaternion)]);
    $('telemetry').textContent = [
      Math.abs(sat.age)>3 ? '⚠ 元期から3日超 · 予測精度低下' : '',
      $('solver').value==='true' && !sat.numeric ? '数値積分範囲外 · SGP4を使用' : '',
      '緯度 '+d.lat.toFixed(3)+'°　経度 '+d.lon.toFixed(3)+'°',
      '高度 '+d.alt.toFixed(1)+' km　'+d.speed.toFixed(3)+' km/s',
      d.light+'　地上局 '+(d.visible?'可視':'不可視'),
      '方位 '+d.az.toFixed(1)+'°　仰角 '+d.el.toFixed(1)+'°',
      '斜距離 '+d.distance.toFixed(1)+' km',
      '直下撮影径 約 '+d.width.toFixed(1)+' km',
      '元期 '+sat.epoch,
      '取得 '+sat.fetched.slice(0,19)+'Z'
    ].filter(Boolean).join('\n');
  }
  function update() {
    if (!current) return;
    fixed.visible = group.visible = $('satellites').checked;
    const d = current.detail;
    orbit.visible = !!d?.path && $('trails').checked;
    ground.visible = !!d?.path && $('ground').checked;
    ring.visible = beam.visible = !!d && $('cone').checked;
    link.visible = !!d?.visible;
  }
  return {render, update, hover, direction: () => current?.detail && fleet.get(current.target).position.clone().normalize()};
}

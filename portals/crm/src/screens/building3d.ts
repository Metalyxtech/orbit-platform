import {
  AmbientLight, BoxGeometry, CircleGeometry, Color, CylinderGeometry, DirectionalLight, EdgesGeometry, Group, HemisphereLight, InstancedMesh,
  LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshStandardMaterial, NeutralToneMapping, PCFSoftShadowMap, PerspectiveCamera, PMREMGenerator, Raycaster, Scene, SphereGeometry, SRGBColorSpace, Vector2, Vector3, WebGLRenderer,
  type BufferGeometry, type Material,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { UNIT_COLOR, type UnitStatus } from '../config';
import { columnsOf } from './tower-plan';

export type Flat = { id: string; tower: string; floor: number; unitNo: string; status: UnitStatus };
export type View = { units: Flat[]; selected: string | null; faded: (u: Flat) => boolean; floor: number | null };
/** A place on the screen for a label the page draws itself, so the text stays sharp. */
export type Pin = { key: string; text: string; sub?: string; kind: 'tower' | 'unit'; x: number; y: number };

const W = 5, D = 6, H = 3.1, SLAB = 0.28, CORE = 2.4, GAP = 11;
type Spot = { u: Flat; at: Vector3; back: boolean };

/** One WebGL scene per page. It draws only when something changed, so an open page costs nothing. */
export function createBuilding(host: HTMLElement, on: { hover: (id: string | null, x: number, y: number) => void; pick: (id: string) => void; pins: (p: Pin[]) => void }) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const renderer = new WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NeutralToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  host.appendChild(renderer.domElement);

  const scene = new Scene();
  const pm = new PMREMGenerator(renderer), room = new RoomEnvironment();
  const env = pm.fromScene(room, 0.04);
  scene.environment = env.texture;
  scene.environmentIntensity = 0.5;
  pm.dispose();
  room.dispose();
  scene.add(new AmbientLight('#ffffff', 0.55), new HemisphereLight('#ffffff', '#c3d0cc', 1.1));
  const sun = new DirectionalLight('#fff6ea', 2);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.05;
  scene.add(sun, sun.target);

  const camera = new PerspectiveCamera(32, 1, 1, 2000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = !calm;
  controls.enablePan = false;
  controls.minPolarAngle = 0.25;
  controls.maxPolarAngle = 1.5;
  // A finger moving up or down still scrolls the page; sideways turns the building.
  renderer.domElement.style.touchAction = 'pan-y';
  const wheel = (e: WheelEvent) => { if (!e.ctrlKey && !e.metaKey) e.stopPropagation(); };
  host.addEventListener('wheel', wheel, { capture: true });

  const mat = (color: string, o: Partial<{ roughness: number; metalness: number; opacity: number }> = {}) => new MeshStandardMaterial({ color, roughness: 0.75, ...o, transparent: o.opacity !== undefined, depthWrite: o.opacity === undefined });
  const M = {
    unit: mat('#ffffff', { roughness: 0.62 }), ghost: mat('#ffffff', { opacity: 0.13 }), glass: mat('#4d6b7c', { roughness: 0.12, metalness: 0.55 }),
    frame: mat('#f7f8f7'), slab: mat('#f3f5f4'), slabGhost: mat('#dfe6e4', { opacity: 0.2 }), core: mat('#d7dedc'), coreGhost: mat('#d7dedc', { opacity: 0.12 }),
    rail: mat('#bcd3da', { roughness: 0.1, metalness: 0.3, opacity: 0.45 }), base: mat('#cfd8d5'), ground: mat('#dfe7e4', { roughness: 1 }), path: mat('#f4f6f5', { roughness: 1 }), leaf: mat('#9db3a4', { roughness: 1 }), trunk: mat('#8b7a68', { roughness: 1 }),
    line: new LineBasicMaterial({ color: '#0b1f1a' }),
  };
  const G = {
    body: new BoxGeometry(W - 0.16, H - SLAB, D - 0.1), window: new BoxGeometry(1.9, 1.75, 0.08), door: new BoxGeometry(1.7, 2.2, 0.08), frame: new BoxGeometry(2.08, 1.93, 0.05), balcony: new BoxGeometry(2.3, 0.14, 1.3), rail: new BoxGeometry(2.3, 0.95, 0.05),
    side: new BoxGeometry(0.08, 1.5, 1.5), one: new BoxGeometry(1, 1, 1), leaf: new SphereGeometry(1.5, 14, 10), trunk: new CylinderGeometry(0.18, 0.22, 1.2, 6),
  };
  const model = new Group();
  scene.add(model);
  const ray = new Raycaster();
  const colors = Object.fromEntries(Object.entries(UNIT_COLOR).map(([k, v]) => [k, new Color(v).lerp(new Color('#ffffff'), 0.02)])) as Record<UnitStatus, Color>;

  let spots: Spot[] = [], hit: { mesh: InstancedMesh; spots: Spot[] }[] = [], tops: { key: string; text: string; at: Vector3 }[] = [], view: View | null = null;
  let box = { w: 20, d: 14, h: 30 }, shape = '', frame = 0, dead = false, last = '';
  let fly: { from: Vector3; to: Vector3; aim: Vector3; aimTo: Vector3; start: number; ms: number } | null = null;

  const instances = (geo: BufferGeometry, m: Material, at: Matrix4[], shadow = true) => {
    const x = new InstancedMesh(geo, m, at.length);
    at.forEach((a, i) => x.setMatrixAt(i, a));
    x.castShadow = shadow;
    x.receiveShadow = shadow;
    x.computeBoundingSphere();
    model.add(x);
    return x;
  };
  const block = (m: Material, w: number, h: number, d: number, x: number, y: number, z: number, shadow = true) => {
    const b = new Mesh(G.one, m);
    b.scale.set(w, h, d);
    b.position.set(x, y, z);
    b.castShadow = shadow;
    b.receiveShadow = shadow;
    model.add(b);
  };
  const clear = () => { for (const c of [...model.children]) { if (c instanceof InstancedMesh) c.dispose(); if (c instanceof LineSegments || c.userData.own) (c as Mesh).geometry.dispose(); model.remove(c); } };

  function build() {
    if (!view) return;
    const v = view;
    clear();
    spots = []; hit = []; tops = [];
    const names = [...new Set(v.units.map((u) => u.tower))];
    const plans = names.map((t) => { const p = columnsOf(v.units.filter((u) => u.tower === t)); const deep = p.columns > 2; const front = deep ? Math.ceil(p.columns / 2) : p.columns; return { t, p, deep, front, w: front * W, d: deep ? D * 2 + CORE : D }; });
    const perRow = Math.max(1, Math.ceil(Math.sqrt(plans.length * 1.6)));
    const rows = Array.from({ length: Math.ceil(plans.length / perRow) }, (_, i) => plans.slice(i * perRow, (i + 1) * perRow));
    const wide = Math.max(1, ...rows.map((r) => r.reduce((n, p) => n + p.w + GAP, -GAP)));
    const deepest = Math.max(D, ...plans.map((p) => p.d)), depth = rows.length * (deepest + GAP) - GAP;
    const glassy = v.units.some(v.faded);
    let high = H;
    rows.forEach((r, ri) => {
      let x = -r.reduce((n, p) => n + p.w + GAP, -GAP) / 2;
      const z = (ri - (rows.length - 1) / 2) * (deepest + GAP);
      for (const p of r) {
        const cx = x + p.w / 2;
        // Looking at one floor: the floors above it are lifted off.
        const shown = p.p.floors.filter((f) => v.floor === null || f <= v.floor);
        block(M.base, p.w + 2.4, 0.7, p.d + 2.4, cx, 0.35, z);
        shown.forEach((f, i) => {
          const y = 0.7 + i * H;
          block(glassy ? M.slabGhost : M.slab, p.w + 0.5, SLAB, p.d + 0.5, cx, y + SLAB / 2, z, !glassy);
          for (const { unit, column } of p.p.rows.get(f)!) {
            const back = column >= p.front;
            const c = back ? column - p.front : column;
            spots.push({ u: unit, back, at: new Vector3(x + (c + 0.5) * W, y + SLAB + (H - SLAB) / 2, z + (p.deep ? (back ? -1 : 1) * (CORE + D) / 2 : 0)) });
          }
        });
        const top = 0.7 + shown.length * H, whole = shown.length === p.p.floors.length;
        if (p.deep && shown.length) block(glassy ? M.coreGhost : M.core, p.w - 0.4, shown.length * H - (whole ? 0 : 0.5), CORE, cx, 0.7 + (shown.length * H - (whole ? 0 : 0.5)) / 2, z, !glassy);
        if (whole) {
          const m = glassy ? M.slabGhost : M.slab, y = top + 0.45;
          block(m, p.w + 0.5, SLAB, p.d + 0.5, cx, top + SLAB / 2, z, !glassy);
          for (const s of [-1, 1]) { block(m, p.w + 0.5, 0.9, 0.18, cx, y, z + s * (p.d / 2 + 0.16), !glassy); block(m, 0.18, 0.9, p.d + 0.5, cx + s * (p.w / 2 + 0.16), y, z, !glassy); }
          block(glassy ? M.coreGhost : M.core, Math.min(4.4, p.w * 0.6), 2.3, Math.min(3.4, p.d * 0.6), cx, top + 1.3, z, !glassy);
        }
        tops.push({ key: p.t, text: `Tower ${p.t}`, at: v.floor === null ? new Vector3(cx, top + 4, z) : new Vector3(cx, top, z - p.d / 2 - 4) });
        high = Math.max(high, 0.7 + p.p.floors.length * H + 3);
        x += p.w + GAP;
      }
    });

    const place = (s: Spot, x = 0, y = 0, z = 0) => { const m = new Matrix4(); if (s.back) m.makeRotationY(Math.PI); return m.setPosition(s.at.x + (s.back ? -x : x), s.at.y + y, s.at.z + (s.back ? -z : z)); };
    const solid = spots.filter((s) => !v.faded(s.u)), ghosts = spots.filter((s) => v.faded(s.u));
    const face = D / 2 - 0.05;
    for (const [list, m] of [[solid, M.unit], [ghosts, M.ghost]] as const) {
      if (!list.length) continue;
      const mesh = instances(G.body, m, list.map((s) => place(s)), m === M.unit);
      list.forEach((s, i) => mesh.setColorAt(i, colors[s.u.status]));
      if (m === M.unit) hit.push({ mesh, spots: list });
    }
    if (solid.length) {
      instances(G.frame, M.frame, solid.map((s) => place(s, -1.2, 0.05, face)), false);
      instances(G.window, M.glass, solid.map((s) => place(s, -1.2, 0.05, face + 0.03)), false);
      instances(G.door, M.glass, solid.map((s) => place(s, 1.15, -0.2, face + 0.02)), false);
      instances(G.balcony, M.slab, solid.map((s) => place(s, 1.15, -(H - SLAB) / 2 + 0.02, face + 0.65)));
      instances(G.rail, M.rail, solid.map((s) => place(s, 1.15, -(H - SLAB) / 2 + 0.55, face + 1.27)), false);
      // Windows on the outside end walls.
      const taken = new Set(spots.map((s) => key(s.at.x, s.at.y, s.at.z)));
      const ends = solid.flatMap((s) => [-1, 1].filter((e) => !taken.has(key(s.at.x + e * W, s.at.y, s.at.z))).map((e) => new Matrix4().setPosition(s.at.x + e * (W / 2 - 0.05), s.at.y + 0.1, s.at.z)));
      if (ends.length) instances(G.side, M.glass, ends, false);
    }
    const on1 = spots.find((s) => s.u.id === v.selected);
    if (on1) for (const g of [0.62, 0.7, 0.78, 0.86]) { const l = new LineSegments(new EdgesGeometry(new BoxGeometry(W + g, H - SLAB + g, D + g)), M.line); l.position.copy(on1.at); l.renderOrder = 2; model.add(l); }

    box = { w: wide, d: depth, h: high };
    const R = Math.hypot(wide, depth) / 2 + 20;
    const ground = new Mesh(new CircleGeometry(R, 72), M.ground);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    ground.userData.own = true;
    model.add(ground);
    block(M.path, wide + 9, 0.08, depth + 9, 0, 0.04, 0);
    const trees = Array.from({ length: 18 }, (_, i) => { const a = (i / 18) * Math.PI * 2 + 0.17, k = R - 5 - (i % 3) * 1.6; return new Vector3(Math.cos(a) * k, 0, Math.sin(a) * k); });
    instances(G.trunk, M.trunk, trees.map((t) => new Matrix4().setPosition(t.x, 0.6, t.z)));
    instances(G.leaf, M.leaf, trees.map((t, i) => new Matrix4().makeScale(1 + (i % 3) * 0.12, 1.05 + (i % 4) * 0.1, 1 + (i % 3) * 0.12).setPosition(t.x, 2.4, t.z)));

    const far = Math.max(R, high) + 20;
    sun.position.set(far * 0.75, high + far * 0.7, far);
    sun.target.position.set(0, high * 0.3, 0);
    Object.assign(sun.shadow.camera, { left: -far, right: far, top: far, bottom: -far, near: 1, far: far * 5 });
    sun.shadow.camera.updateProjectionMatrix();
    renderer.shadowMap.needsUpdate = true;
  }

  /** Where the camera stands to see everything, or down onto one floor. */
  function home() {
    const f = view?.floor ?? null;
    const shownH = f === null ? box.h : Math.min(box.h, 0.7 + H * Math.max(1, ...[...new Set(spots.map((s) => s.u.tower))].map((t) => new Set(spots.filter((s) => s.u.tower === t).map((s) => s.u.floor)).size)));
    const aim = new Vector3(0, f === null ? shownH * 0.47 : shownH - H, 0);
    const dir = (f === null ? new Vector3(0.62, 0.36, 1) : new Vector3(0.35, 1.5, 1)).normalize();
    // Step back until every corner of the site is inside the picture.
    const look = new Matrix4().lookAt(dir, new Vector3(), new Vector3(0, 1, 0));
    const [rx, up] = [new Vector3().setFromMatrixColumn(look, 0), new Vector3().setFromMatrixColumn(look, 1)];
    const tan = Math.tan((camera.fov * Math.PI) / 360);
    let dist = 20;
    for (const x of [-1, 1]) for (const z of [-1, 1]) for (const y of f === null ? [0, shownH + 1.5] : [shownH - H, shownH]) {
      const p = new Vector3((x * (box.w + 3)) / 2, y, (z * (box.d + 3)) / 2).sub(aim);
      dist = Math.max(dist, p.dot(dir) + Math.max(Math.abs(p.dot(rx)) / (tan * camera.aspect), Math.abs(p.dot(up)) / tan) * 1.08);
    }
    controls.minDistance = dist * 0.25;
    controls.maxDistance = dist * 1.8;
    return { to: aim.clone().addScaledVector(dir, dist), aimTo: aim };
  }
  function travel(to: Vector3, aimTo: Vector3, ms = 650) {
    if (calm || ms === 0) { fly = null; camera.position.copy(to); controls.target.copy(aimTo); controls.update(); return draw(); }
    fly = { from: camera.position.clone(), to, aim: controls.target.clone(), aimTo, start: performance.now(), ms };
    draw();
  }

  const project = (p: Vector3) => { const q = p.clone().project(camera); return { x: ((q.x + 1) / 2) * host.clientWidth, y: ((1 - q.y) / 2) * host.clientHeight }; };
  function pins() {
    const out: Pin[] = tops.map((t) => ({ key: `t${t.key}`, text: t.text, kind: 'tower', ...project(t.at) }));
    const f = view?.floor ?? null;
    // One floor: name every unit on it. The whole building: only the chosen unit.
    for (const s of spots) if (f === null ? s.u.id === view?.selected : s.u.floor === f && !view!.faded(s.u)) out.push({ key: s.u.id, text: s.u.unitNo, kind: 'unit', ...project(s.at.clone().setY(s.at.y + H / 2)) });
    const sign = out.map((o) => `${o.key}${Math.round(o.x)},${Math.round(o.y)}`).join();
    if (sign !== last) { last = sign; on.pins(out); }
  }
  function draw() { if (!frame && !dead) frame = requestAnimationFrame(tick); }
  function tick(now: number) {
    frame = 0;
    if (dead) return;
    if (fly) {
      const k = Math.min(1, Math.max(0, (now - fly.start) / fly.ms)), e = 1 - (1 - k) ** 3;
      camera.position.lerpVectors(fly.from, fly.to, e);
      controls.target.lerpVectors(fly.aim, fly.aimTo, e);
      if (k === 1) fly = null;
      draw();
    }
    controls.update(); // asks for another frame while it is still gliding
    renderer.render(scene, camera);
    pins();
  }
  controls.addEventListener('change', draw);
  controls.addEventListener('start', () => { fly = null; });

  const point = new Vector2();
  function under(e: PointerEvent) {
    const r = renderer.domElement.getBoundingClientRect();
    point.set(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2);
    ray.setFromCamera(point, camera);
    let best: { d: number; s: Spot } | null = null;
    for (const h of hit) for (const x of ray.intersectObject(h.mesh, false)) if (x.instanceId !== undefined && (!best || x.distance < best.d)) best = { d: x.distance, s: h.spots[x.instanceId] };
    return best?.s.u.id ?? null;
  }
  let down: { x: number; y: number } | null = null;
  const el = renderer.domElement;
  const move = (e: PointerEvent) => {
    if (e.buttons || e.pointerType === 'touch') return on.hover(null, 0, 0);
    const id = under(e), r = el.getBoundingClientRect();
    el.style.cursor = id ? 'pointer' : 'grab';
    on.hover(id, e.clientX - r.left, e.clientY - r.top);
  };
  const press = (e: PointerEvent) => { down = { x: e.clientX, y: e.clientY }; };
  const release = (e: PointerEvent) => { if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 6) { const id = under(e); if (id) on.pick(id); } down = null; };
  const leave = () => on.hover(null, 0, 0);
  el.addEventListener('pointermove', move);
  el.addEventListener('pointerdown', press);
  el.addEventListener('pointerup', release);
  el.addEventListener('pointerleave', leave);

  let sized = false;
  const size = new ResizeObserver(() => {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (view) { const t = home(); if (!sized && !calm) { camera.position.copy(t.to).multiplyScalar(1.5).setY(t.to.y * 1.9); controls.target.copy(t.aimTo); } travel(t.to, t.aimTo, sized ? 0 : 1100); sized = true; }
  });
  size.observe(host);

  return {
    show(next: View) {
      const s = `${next.floor}|${next.units.map((u) => u.id).join()}`, moved = s !== shape;
      view = next;
      shape = s;
      build();
      if (moved && sized) { const t = home(); travel(t.to, t.aimTo); }
      last = '';
      draw();
    },
    turn(quarter: number) { const o = camera.position.clone().sub(controls.target).applyAxisAngle(new Vector3(0, 1, 0), (quarter * Math.PI) / 4); travel(controls.target.clone().add(o), controls.target.clone(), 450); },
    zoom(k: number) { const o = camera.position.clone().sub(controls.target); o.setLength(Math.min(controls.maxDistance, Math.max(controls.minDistance, o.length() * k))); travel(controls.target.clone().add(o), controls.target.clone(), 250); },
    reset() { const t = home(); travel(t.to, t.aimTo); },
    destroy() {
      dead = true;
      cancelAnimationFrame(frame);
      size.disconnect();
      controls.dispose();
      host.removeEventListener('wheel', wheel, { capture: true });
      clear();
      for (const g of Object.values(G)) g.dispose();
      for (const m of Object.values(M)) m.dispose();
      env.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      el.remove();
    },
  };
}
const key = (x: number, y: number, z: number) => `${Math.round(x)},${Math.round(y * 10)},${Math.round(z)}`;

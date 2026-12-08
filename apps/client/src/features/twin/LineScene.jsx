import { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { Color, Object3D } from 'three';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { stateColor } from './useTokenColors.js';
import { flowOrder, productLooks } from './frames.js';

// Pieces of a 3D line, shared by the one-line twin (TwinScene) and the whole factory
// (PlantScene). Loaded lazily with them, so Three.js stays out of the other pages' bundles.

export const MACHINE = [1.4, 0.7, 0.72];
const MAX_CARTONS = 48;
const CARTON = [0.3, 0.2, 0.24];
const BELT_TOP = 0.11;

export function Machine({ m, frame, colors, bottleneck, selected, animate, dim, onSelect }) {
  const halo = useRef();
  const beacon = useRef();
  const state = frame?.state ?? 'idle';
  // Machines are see-through, so the product can be watched going in, being worked on and
  // coming out. Waiting machines are fainter, in the muted tone; working machines take their
  // cause colour.
  const color = stateColor(colors, state, colors.muted);
  const waiting = state === 'blocked' || state === 'starved' || state === 'idle';
  const broken = state === 'breakdown';
  const opacity = (waiting ? 0.3 : 0.55) * (dim ? 0.5 : 1);

  // The bottleneck's halo and a broken machine's beacon pulse while playing (never under
  // reduced motion: `animate` is off then).
  useFrame(({ clock }) => {
    const wave = Math.sin(clock.elapsedTime * 2.4);
    if (halo.current) {
      const s = animate ? 1 + 0.05 * wave : 1;
      halo.current.scale.set(s, 1, s);
      halo.current.material.opacity = (animate ? 0.8 + 0.2 * wave : 0.9) * (dim ? 0.4 : 1);
    }
    if (beacon.current) {
      const s = animate ? 1 + 0.35 * Math.max(0, Math.sin(clock.elapsedTime * 6)) : 1;
      beacon.current.scale.set(s, s, s);
    }
  });

  const [x, , z] = m.position;
  return (
    <group position={[x, 0, z]}>
      <mesh
        position={[0, MACHINE[1] / 2, 0]}
        castShadow
        onClick={(e) => {
          e.stopPropagation();
          onSelect?.(m.id);
        }}
        onPointerOver={() => (document.body.style.cursor = 'pointer')}
        onPointerOut={() => (document.body.style.cursor = '')}
      >
        <boxGeometry args={MACHINE} />
        <meshStandardMaterial
          color={color}
          roughness={0.6}
          metalness={0.15}
          transparent
          opacity={opacity}
          depthWrite={false}
        />
      </mesh>
      {/* Status strip on top: the machine's own state colour. */}
      <mesh position={[0, MACHINE[1] + 0.02, 0]}>
        <boxGeometry args={[MACHINE[0] * 0.9, 0.04, MACHINE[2] * 0.25]} />
        <meshBasicMaterial
          color={waiting ? colors.muted : color}
          transparent={dim}
          opacity={dim ? 0.35 : 1}
        />
      </mesh>
      {broken && (
        <mesh ref={beacon} position={[MACHINE[0] / 2 - 0.12, MACHINE[1] + 0.12, 0]}>
          <sphereGeometry args={[0.08, 12, 12]} />
          <meshBasicMaterial color={colors['cause-breakdown']} />
        </mesh>
      )}
      {bottleneck && (
        <mesh ref={halo} position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.95, 1.12, 48]} />
          <meshBasicMaterial color={colors.bottleneck} transparent opacity={0.9} />
        </mesh>
      )}
      {selected && (
        <mesh position={[0, MACHINE[1] / 2, 0]}>
          <boxGeometry args={[MACHINE[0] + 0.12, MACHINE[1] + 0.12, MACHINE[2] + 0.12]} />
          <meshBasicMaterial color={colors.text} wireframe />
        </mesh>
      )}
      <Html position={[0, MACHINE[1] + 0.45, 0]} center distanceFactor={9} zIndexRange={[10, 0]}>
        <div className="pointer-events-none flex flex-col items-center gap-0.5">
          {broken && (
            <span className="flex items-center gap-1 whitespace-nowrap rounded border border-cause-breakdown bg-surface px-1.5 py-0.5 text-2xs font-semibold text-text">
              <AlertTriangle className="h-3 w-3 text-cause-breakdown" aria-hidden="true" />
              Breakdown
            </span>
          )}
          {state === 'changeover' && (
            <span className="flex items-center gap-1 whitespace-nowrap rounded border border-cause-changeover bg-surface px-1.5 py-0.5 text-2xs text-text">
              <RefreshCw className="h-3 w-3 text-cause-changeover" aria-hidden="true" />
              Changeover
            </span>
          )}
          <span
            className={
              'whitespace-nowrap rounded border bg-surface/90 px-1.5 py-0.5 text-center font-mono text-2xs leading-tight' +
              (bottleneck ? ' border-bottleneck' : '') +
              (dim ? ' text-muted opacity-60' : ' text-text')
            }
          >
            {m.code}
          </span>
        </div>
      </Html>
    </group>
  );
}

/** A belt between two places; `lead` belts (before the first / after the last machine) touch
 * only one machine, so only that end is shortened. */
export function Conveyor({ from, to, color, dim, lead }) {
  const dx = to[0] - from[0];
  const dz = to[2] - from[2];
  const full = Math.hypot(dx, dz);
  const cut = lead ? MACHINE[0] / 2 : MACHINE[0];
  const len = Math.max(0.1, full - cut);
  const angle = Math.atan2(-dz, dx);
  // Centre of the belt: shifted away from the machine on lead belts.
  const shift = lead === 'in' ? -MACHINE[0] / 4 : lead === 'out' ? MACHINE[0] / 4 : 0;
  const ux = full ? dx / full : 1;
  const uz = full ? dz / full : 0;
  return (
    <mesh
      position={[(from[0] + to[0]) / 2 + ux * shift, 0.08, (from[2] + to[2]) / 2 + uz * shift]}
      rotation={[0, angle, 0]}
    >
      <boxGeometry args={[len, 0.06, 0.34]} />
      <meshStandardMaterial
        color={color}
        roughness={0.8}
        transparent={dim}
        opacity={dim ? 0.4 : 1}
      />
    </mesh>
  );
}

export function Buffer({ b, color, dim }) {
  const [x, , z] = b.position;
  return (
    <mesh position={[x, 0.06, z]}>
      <boxGeometry args={[1.2, 0.12, 0.8]} />
      <meshStandardMaterial color={color} roughness={0.9} transparent opacity={dim ? 0.2 : 0.5} />
    </mesh>
  );
}

// ---------------------------------------------------------------------------------------------
// The product stream: products ride one belt through every machine, slowly enough to follow.
// Each machine holds a product while it works on it and changes it (the bottle is filled,
// capped, labelled...). The machine states of the run at the playhead drive it: a slow machine
// takes longer per product, so a queue builds before it; a broken, changing-over or blocked
// machine holds its product, so products back up behind it and the belt after it empties.

/** Belt speed (scene units per real second), space between products, time in a machine. */
const SPEED = 0.34;
const GAP = 0.62;
// Products are drawn larger than life so each change (cap, label, tick) reads from the camera.
const PRODUCT_SCALE = 1.7;
const DWELL = 1.6;
const FALL_SEC = 0.9;
const LEAD_IN = 1.8;
const LEAD_OUT = 2;
const HOLDING = new Set(['breakdown', 'changeover', 'blocked']);

/** The belt path: floor points from before the first machine to after the last. */
function buildPath(layout, order) {
  const pos = new Map(layout.machines.map((m) => [m.id, m.position]));
  const centres = order.map((id) => pos.get(id));
  if (centres.length === 0) return null;
  const dirAt = (i) => {
    const a = centres[Math.max(0, i - 1)];
    const b = centres[Math.min(centres.length - 1, Math.max(1, i))];
    const dx = b[0] - a[0];
    const dz = b[2] - a[2];
    const len = Math.hypot(dx, dz);
    return len ? [dx / len, dz / len] : [1, 0];
  };
  const [ix, iz] = dirAt(0);
  const [ox, oz] = dirAt(centres.length - 1);
  const first = centres[0];
  const last = centres.at(-1);
  const pts = [
    [first[0] - ix * LEAD_IN, first[2] - iz * LEAD_IN],
    ...centres.map((c) => [c[0], c[2]]),
    [last[0] + ox * LEAD_OUT, last[2] + oz * LEAD_OUT],
  ];
  const cum = [0];
  for (let i = 1; i < pts.length; i++)
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, cum, total: cum.at(-1), stops: cum.slice(1, -1) };
}

/** [x, z, angle] at distance s along the path. */
function pointAt(path, s) {
  const { pts, cum } = path;
  let i = 1;
  while (i < cum.length - 1 && cum[i] < s) i++;
  const span = cum[i] - cum[i - 1] || 1;
  const f = Math.min(1, Math.max(0, (s - cum[i - 1]) / span));
  const [ax, az] = pts[i - 1];
  const [bx, bz] = pts[i];
  return [ax + (bx - ax) * f, az + (bz - az) * f, Math.atan2(-(bz - az), bx - ax)];
}

/** A stable pseudo-random number in [0, 1) for a product at a machine (which ones are rejected). */
const chance = (id, k) => {
  let h = (id * 2654435761) ^ ((k + 1) * 40503);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/**
 * The parts a product is drawn with, per product type: geometry, where it sits (y), when it
 * shows (from the product's features) and its colour token. Features come from the machines
 * it has passed (PRODUCT_STEPS).
 */
const PARTS = {
  liquid: [
    // The bottle: grey until rinsed, then clean (see-through).
    [
      'bottle',
      'cyl',
      [0.075, 0.085, 0.3, 14],
      0.15,
      (f) => !f.has('cased'),
      (f) => (f.has('clean') ? 'surface2' : 'muted'),
      0.6,
    ],
    [
      'juice',
      'cyl',
      [0.066, 0.076, 0.19, 14],
      0.1,
      (f) => f.has('filled') && !f.has('cased'),
      () => 'cause-changeover',
    ],
    [
      'cap',
      'cyl',
      [0.042, 0.042, 0.06, 10],
      0.33,
      (f) => f.has('capped') && !f.has('cased'),
      () => 'text',
    ],
    [
      'label',
      'cyl',
      [0.089, 0.089, 0.1, 14],
      0.16,
      (f) => f.has('labelled') && !f.has('cased'),
      () => 'good',
    ],
    [
      'tick',
      'sphere',
      [0.035, 8, 8],
      0.42,
      (f) => f.has('checked') && !f.has('cased'),
      () => 'good',
    ],
    ['carton', 'box', [0.34, 0.26, 0.3], 0.13, (f) => f.has('cased'), () => 'good'],
  ],
  solid: [
    ['dough', 'sphere', [0.1, 12, 10], 0.1, (f) => !f.has('shaped'), () => 'surface2'],
    [
      'biscuit',
      'cyl',
      [0.15, 0.15, 0.045, 18],
      0.025,
      (f) => f.has('shaped') && !f.has('wrapped') && !f.has('cased'),
      (f) => (f.has('baked') ? 'muted' : 'surface2'),
    ],
    [
      'pack',
      'box',
      [0.34, 0.09, 0.22],
      0.045,
      (f) => f.has('wrapped') && !f.has('cased'),
      () => 'surface2',
    ],
    [
      'band',
      'box',
      [0.35, 0.095, 0.07],
      0.045,
      (f) => f.has('wrapped') && !f.has('cased'),
      () => 'good',
    ],
    [
      'tick',
      'sphere',
      [0.035, 8, 8],
      0.16,
      (f) => f.has('checked') && !f.has('cased'),
      () => 'good',
    ],
    ['carton', 'box', [0.34, 0.26, 0.3], 0.13, (f) => f.has('cased'), () => 'good'],
  ],
  powder: [
    [
      'heap',
      'cyl',
      [0.01, 0.12, 0.14, 12],
      0.07,
      (f) => !f.has('filled'),
      (f) => (f.has('blended') ? 'text' : 'muted'),
    ],
    [
      'pouch',
      'box',
      [0.18, 0.26, 0.08],
      0.13,
      (f) => f.has('filled') && !f.has('cased'),
      () => 'surface2',
    ],
    [
      'seal',
      'box',
      [0.185, 0.045, 0.085],
      0.245,
      (f) => f.has('sealed') && !f.has('cased'),
      () => 'text',
    ],
    [
      'label',
      'box',
      [0.185, 0.08, 0.085],
      0.12,
      (f) => f.has('labelled') && !f.has('cased'),
      () => 'good',
    ],
    [
      'tick',
      'sphere',
      [0.035, 8, 8],
      0.32,
      (f) => f.has('checked') && !f.has('cased'),
      () => 'good',
    ],
    ['carton', 'box', [0.34, 0.26, 0.3], 0.13, (f) => f.has('cased'), () => 'good'],
  ],
};
const MAX_PRODUCTS = 160;

function PartGeometry({ kind, args }) {
  if (kind === 'cyl') return <cylinderGeometry args={args} />;
  if (kind === 'sphere') return <sphereGeometry args={args} />;
  return <boxGeometry args={args} />;
}

function ProductStream({ layout, order, frames, productType, colors, moving, dim }) {
  const parts = PARTS[productType] ?? PARTS.liquid;
  const meshes = useRef([]);
  const invalidate = useThree((st) => st.invalidate);
  const dummy = useMemo(() => new Object3D(), []);
  const tint = useMemo(() => new Color(), []);
  const framesRef = useRef(frames);
  framesRef.current = frames;

  const path = useMemo(() => buildPath(layout, order), [layout, order]);
  const machines = useMemo(() => {
    const byId = new Map(layout.machines.map((m) => [m.id, m]));
    const list = order.map((id) => byId.get(id));
    const fastest = Math.max(1, ...list.map((m) => m?.speed ?? 0));
    return list.map((m) => ({
      id: m.id,
      // Slower machines hold each product longer (so their queue grows).
      dwell: Math.min(4, Math.max(0.6, DWELL * (fastest / (m.speed || fastest)))),
      rejectRate: Math.min(0.4, m.rejectRate ?? 0),
    }));
  }, [layout, order]);
  const looks = useMemo(
    () =>
      productLooks(
        order.map((id) => layout.machines.find((m) => m.id === id)?.type),
        productType,
      ),
    [layout, order, productType],
  );

  // The products on the belt, front first: { id, s, stage, wait, fall }. Starts full.
  const state = useRef(null);
  if (!state.current || state.current.path !== path) {
    const products = [];
    let id = 1;
    if (path) {
      for (let s = path.total - GAP * 2; s > 0; s -= GAP * 2.2) {
        const stage = path.stops.filter((stop) => stop < s - 0.01).length;
        products.push({ id: id++, s, stage, wait: -1, fall: null, side: 1 });
      }
    }
    state.current = { path, products, nextId: id };
  }

  const step = (dt) => {
    const st = state.current;
    if (!st.path) return;
    const { stops, total } = st.path;
    const n = stops.length;
    const canWork = (k) => !HOLDING.has(framesRef.current.get(machines[k]?.id)?.state);
    let ahead = null;
    for (const p of st.products) {
      if (p.fall !== null) {
        p.fall += dt;
        continue;
      }
      const k = p.stage;
      if (p.wait >= 0) {
        // Inside machine k, being worked on.
        if (canWork(k)) p.wait -= dt;
        if (p.wait < 0) {
          p.stage = k + 1;
          if (machines[k].rejectRate > 0 && chance(p.id, k) < machines[k].rejectRate) {
            p.fall = 0; // rejected: off the belt into the bin
            p.side = chance(p.id, k + 7) < 0.5 ? 1 : -1;
            continue;
          }
        }
        ahead = p;
        continue;
      }
      let target = p.s + SPEED * dt;
      if (ahead) {
        target = Math.min(target, ahead.s - GAP);
        // One product in a machine at a time: wait at its entry while the one ahead is
        // inside (being worked on, or not yet out of the box).
        if (k < n) {
          const entry = stops[k] - MACHINE[0] / 2 - 0.12;
          const inside =
            (ahead.stage === k && ahead.s > entry) ||
            (ahead.stage === k + 1 && ahead.s < stops[k] + MACHINE[0] / 2);
          if (inside) target = Math.min(target, entry);
        }
      }
      if (k < n && target >= stops[k]) {
        target = stops[k];
        p.wait = machines[k].dwell;
      }
      p.s = Math.max(p.s, Math.min(target, total + 0.01));
      ahead = p;
    }
    st.products = st.products.filter((p) => (p.fall === null ? p.s < total : p.fall < FALL_SEC));
    // New raw product at the start when there is room.
    const lastP = st.products.findLast((p) => p.fall === null);
    if ((!lastP || lastP.s > GAP) && st.products.length < MAX_PRODUCTS)
      st.products.push({ id: st.nextId++, s: 0, stage: 0, wait: -1, fall: null, side: 1 });
  };

  const draw = () => {
    const st = state.current;
    if (!st.path) return;
    const counts = parts.map(() => 0);
    for (const p of st.products) {
      const [x, z, angle] = pointAt(st.path, p.s);
      const look = looks[Math.min(p.stage, looks.length - 1)];
      let ox = 0;
      let oz = 0;
      let oy = 0;
      let tilt = 0;
      if (p.fall !== null) {
        // Pushed sideways off the belt into the reject bin.
        const f = Math.min(1, p.fall / FALL_SEC);
        const side = 0.75 * f * p.side;
        ox = -Math.sin(angle) * side;
        oz = -Math.cos(angle) * side;
        oy = -0.1 * f * f;
        tilt = f * 1.2 * p.side;
      }
      parts.forEach(([, , , y, show, color], i) => {
        const mesh = meshes.current[i];
        if (!mesh || !show(look) || counts[i] >= MAX_PRODUCTS) return;
        dummy.position.set(x + ox, BELT_TOP + y * PRODUCT_SCALE + oy, z + oz);
        dummy.rotation.set(tilt, angle, 0);
        dummy.scale.setScalar(PRODUCT_SCALE);
        dummy.updateMatrix();
        mesh.setMatrixAt(counts[i], dummy.matrix);
        mesh.setColorAt(
          counts[i],
          tint.set(p.fall !== null ? colors['cause-rework'] : colors[color(look)]),
        );
        counts[i] += 1;
      });
    }
    parts.forEach((_, i) => {
      const mesh = meshes.current[i];
      if (!mesh) return;
      mesh.count = counts[i];
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    });
  };

  useFrame((_, delta) => {
    if (moving) step(Math.min(delta, 0.1));
    draw();
  });
  useLayoutEffect(() => {
    draw();
    invalidate();
  });

  return parts.map(([key, kind, args, , , , opacity = 1], i) => (
    <instancedMesh
      key={key}
      ref={(el) => (meshes.current[i] = el)}
      args={[undefined, undefined, MAX_PRODUCTS]}
      castShadow
    >
      <PartGeometry kind={kind} args={args} />
      <meshStandardMaterial
        roughness={0.45}
        transparent={opacity < 1 || dim}
        opacity={opacity * (dim ? 0.4 : 1)}
      />
    </instancedMesh>
  ));
}

/** The belt before the first machine and after the last (the machines' belts join the rest). */
function EndBelts({ layout, order, color, dim }) {
  const path = useMemo(() => buildPath(layout, order), [layout, order]);
  if (!path || path.pts.length < 3) return null;
  const [s0, s1] = [path.pts[0], path.pts[1]];
  const [e0, e1] = [path.pts.at(-2), path.pts.at(-1)];
  const toPos = ([x, z]) => [x, 0, z];
  return (
    <>
      <Conveyor from={toPos(s0)} to={toPos(s1)} color={color} dim={dim} lead="in" />
      <Conveyor from={toPos(e0)} to={toPos(e1)} color={color} dim={dim} lead="out" />
    </>
  );
}

/** A bin beside every machine that rejects products (QC), in the rework colour. */
function RejectBins({ layout, order, colors, dim }) {
  const path = useMemo(() => buildPath(layout, order), [layout, order]);
  if (!path) return null;
  return order.map((id, k) => {
    const m = layout.machines.find((x) => x.id === id);
    if (!m || !(m.rejectRate > 0)) return null;
    const [x, z, angle] = pointAt(path, path.stops[k]);
    return [1, -1].map((side) => (
      <mesh
        key={`${id}${side}`}
        position={[x - Math.sin(angle) * 0.8 * side, 0.08, z - Math.cos(angle) * 0.8 * side]}
        rotation={[0, angle, 0]}
      >
        <boxGeometry args={[0.5, 0.16, 0.3]} />
        <meshStandardMaterial
          color={colors['cause-rework']}
          transparent
          opacity={dim ? 0.25 : 0.55}
        />
      </mesh>
    ));
  });
}

/** The cases packed so far (from the run's flow) stacked as cartons after the line. */
function CartonStack({ layout, order, cases, colors, dim }) {
  const ref = useRef();
  const invalidate = useThree((st) => st.invalidate);
  const dummy = useMemo(() => new Object3D(), []);
  const path = useMemo(() => buildPath(layout, order), [layout, order]);
  const end = path ? pointAt(path, path.total) : null;
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box || !end) return;
    const [ex, ez, angle] = end;
    const dx = Math.cos(angle);
    const dz = -Math.sin(angle);
    const n = Math.min(MAX_CARTONS, cases);
    for (let c = 0; c < n; c++) {
      const layer = Math.floor(c / 8);
      const ahead = 0.35 + Math.floor((c % 8) / 4) * (CARTON[0] + 0.04);
      const side = ((c % 4) - 1.5) * (CARTON[2] + 0.04);
      dummy.position.set(
        ex + dx * ahead - dz * side,
        CARTON[1] / 2 + layer * (CARTON[1] + 0.02),
        ez + dz * ahead + dx * side,
      );
      dummy.rotation.set(0, angle, 0);
      dummy.updateMatrix();
      box.setMatrixAt(c, dummy.matrix);
    }
    box.count = n;
    box.instanceMatrix.needsUpdate = true;
    invalidate();
  }, [cases, end, dummy, invalidate]);
  if (!end) return null;
  return (
    <>
      <instancedMesh ref={ref} args={[undefined, undefined, MAX_CARTONS]} castShadow>
        <boxGeometry args={CARTON} />
        <meshStandardMaterial
          color={colors.good}
          roughness={0.85}
          transparent={dim}
          opacity={dim ? 0.4 : 1}
        />
      </instancedMesh>
      <Html
        position={[end[0] + Math.cos(end[2]) * 0.7, 1.1, end[1] - Math.sin(end[2]) * 0.7]}
        center
        distanceFactor={9}
        zIndexRange={[10, 0]}
      >
        <div className="pointer-events-none whitespace-nowrap rounded border bg-surface/90 px-1.5 py-0.5 font-mono text-2xs text-text">
          {cases.toLocaleString('en-IN')} cases
        </div>
      </Html>
    </>
  );
}

/**
 * One line: see-through machines (state colour, breakdown sign), the belts, the product
 * stream and the packed cartons.
 * props: layout (sceneLayout), frames (Map id → { state, queue, output }), units (the run's
 * flow at this moment, for the case count; or null), productType, colors, bottleneckId,
 * selectedId, onSelect(id), animate (playing), dim.
 */
export function LineContent({
  layout,
  frames,
  units,
  productType,
  colors,
  bottleneckId,
  selectedId,
  onSelect,
  animate,
  dim = false,
}) {
  const order = useMemo(() => flowOrder(layout), [layout]);
  return (
    <>
      {layout.conveyors.map((c) => (
        <Conveyor key={c.id} from={c.from} to={c.to} color={colors.border} dim={dim} />
      ))}
      <EndBelts layout={layout} order={order} color={colors.border} dim={dim} />
      {layout.buffers.map((b) => (
        <Buffer key={b.id} b={b} color={colors.muted} dim={dim} />
      ))}
      {layout.machines.map((m) => (
        <Machine
          key={m.id}
          m={m}
          frame={frames.get(m.id)}
          colors={colors}
          bottleneck={m.id === bottleneckId}
          selected={m.id === selectedId}
          animate={animate}
          dim={dim}
          onSelect={onSelect}
        />
      ))}
      <RejectBins layout={layout} order={order} colors={colors} dim={dim} />
      <ProductStream
        layout={layout}
        order={order}
        frames={frames}
        productType={productType}
        colors={colors}
        moving={animate}
        dim={dim}
      />
      {units && (
        <CartonStack layout={layout} order={order} cases={units.cases} colors={colors} dim={dim} />
      )}
    </>
  );
}

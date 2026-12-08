import { useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import { Color, Object3D } from 'three';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { stateColor } from './useTokenColors.js';

// Pieces of a 3D line, shared by the one-line twin (TwinScene) and the whole factory
// (PlantScene). Loaded lazily with them, so Three.js stays out of the other pages' bundles.

export const MACHINE = [1.4, 0.7, 0.72];
const QUEUE_SHOWN = 12;
const STREAM_MAX = 6;
const MAX_MOVING = 300;
const MAX_CARTONS = 48;
const CARTON = [0.3, 0.2, 0.24];
const BELT_TOP = 0.11;

/** The unit's shape per product: a bottle, a biscuit box, a pouch. [kind, args, height]. */
const PRODUCT_SHAPES = {
  liquid: ['cylinder', [0.07, 0.085, 0.28, 12], 0.28],
  solid: ['box', [0.3, 0.09, 0.2], 0.09],
  powder: ['box', [0.17, 0.24, 0.07], 0.24],
};
const shapeOf = (type) => PRODUCT_SHAPES[type] ?? PRODUCT_SHAPES.liquid;

function ProductGeometry({ type }) {
  const [kind, args] = shapeOf(type);
  return kind === 'cylinder' ? <cylinderGeometry args={args} /> : <boxGeometry args={args} />;
}

/** Flow direction at each machine (unit vector on the floor), from the conveyors into it. */
export function machineDirs(layout) {
  const dirs = new Map();
  for (const m of layout.machines) {
    const into = layout.conveyors.find((c) => c.downId === m.id && c.to === m.position);
    const out = layout.conveyors.find((c) => c.upId === m.id);
    let dx = 1;
    let dz = 0;
    const c = into ?? out;
    if (c) {
      dx = c.to[0] - c.from[0];
      dz = c.to[2] - c.from[2];
      const len = Math.hypot(dx, dz) || 1;
      dx /= len;
      dz /= len;
    }
    dirs.set(m.id, [dx, dz]);
  }
  return dirs;
}

/**
 * A unit's look as it goes down the line: grey when raw, turning to the finished (good)
 * colour machine by machine; the rework colour while sent back.
 */
function unitColor(target, colors, stage, last, rework) {
  if (rework) return target.set(colors['cause-rework']);
  const k = Math.min(1, stage / Math.max(1, last + 1));
  return target.set(colors.muted).lerp(new Color(colors.good), k);
}

export function Machine({ m, frame, colors, bottleneck, selected, animate, dim, onSelect }) {
  const halo = useRef();
  const beacon = useRef();
  const state = frame?.state ?? 'idle';
  // Waiting machines are drawn in the muted tone, see-through, so they read as "not working"
  // on both themes; working machines take their cause colour.
  const color = stateColor(colors, state, colors.muted);
  const waiting = state === 'blocked' || state === 'starved' || state === 'idle';
  const broken = state === 'breakdown';
  const opacity = (waiting ? 0.4 : 1) * (dim ? 0.35 : 1);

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
          transparent={opacity < 1}
          opacity={opacity}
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

export function Conveyor({ from, to, color, dim }) {
  const dx = to[0] - from[0];
  const dz = to[2] - from[2];
  const len = Math.max(0.1, Math.hypot(dx, dz) - MACHINE[0]);
  const angle = Math.atan2(-dz, dx);
  return (
    <mesh position={[(from[0] + to[0]) / 2, 0.08, (from[2] + to[2]) / 2]} rotation={[0, angle, 0]}>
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

/**
 * Units waiting in front of each machine (its queue at this minute), stacked in rows: a pile
 * grows in front of a machine that is down or slow.
 */
function QueuePiles({ machines, dirs, frames, productType, colors, dim }) {
  const ref = useRef();
  const invalidate = useThree((st) => st.invalidate);
  const dummy = useMemo(() => new Object3D(), []);
  const [, , h] = shapeOf(productType);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    let k = 0;
    for (const m of machines) {
      const q = Math.min(QUEUE_SHOWN, Math.round(frames.get(m.id)?.queue ?? 0));
      const [dx, dz] = dirs.get(m.id) ?? [1, 0];
      const [x, , z] = m.position;
      for (let u = 0; u < q; u++) {
        const col = u % 3;
        const row = Math.floor((u % 6) / 3);
        const layer = Math.floor(u / 6);
        const back = MACHINE[0] / 2 + 0.25 + row * 0.2;
        const side = (col - 1) * 0.17;
        dummy.position.set(
          x - dx * back - dz * side,
          h / 2 + layer * (h + 0.02),
          z - dz * back + dx * side,
        );
        dummy.rotation.set(0, Math.atan2(-dz, dx), 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(k++, dummy.matrix);
      }
    }
    mesh.count = k;
    mesh.instanceMatrix.needsUpdate = true;
    invalidate();
  }, [machines, dirs, frames, dummy, h, invalidate]);
  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, Math.max(1, machines.length * QUEUE_SHOWN)]}
      castShadow
    >
      <ProductGeometry type={productType} />
      <meshStandardMaterial
        color={colors.muted}
        roughness={0.5}
        transparent={dim}
        opacity={dim ? 0.35 : 1}
      />
    </instancedMesh>
  );
}

/**
 * Products riding the conveyors: they move while the machine before the belt works (more of
 * them the more it makes), and stand packed at the end of the belt when the machine after it
 * is down, changing over or blocked. A stopped machine leaves the belt after it empty.
 */
function ConveyorStreams({ conveyors, frames, productType, colors, moving, dim }) {
  const ref = useRef();
  const dummy = useMemo(() => new Object3D(), []);
  const tint = useMemo(() => new Color(), []);
  const good = useMemo(() => new Color(colors.good), [colors.good]);
  const phase = useRef(0);
  const [, , h] = shapeOf(productType);
  const invalidate = useThree((st) => st.invalidate);

  const rank = useMemo(() => {
    const xs = [...new Set(conveyors.flatMap((c) => [c.upId, c.downId]).filter(Boolean))];
    const pos = new Map(conveyors.map((c) => [c.upId, c.from[0]]));
    const order = xs.sort((a, b) => (pos.get(a) ?? 1e9) - (pos.get(b) ?? 1e9));
    return new Map(order.map((id, i) => [id, i / Math.max(1, order.length - 1)]));
  }, [conveyors]);
  const belts = useMemo(
    () =>
      conveyors
        .map((c) => {
          const dx = c.to[0] - c.from[0];
          const dz = c.to[2] - c.from[2];
          const len = Math.hypot(dx, dz);
          const ux = dx / (len || 1);
          const uz = dz / (len || 1);
          const start = MACHINE[0] / 2 + 0.05;
          const end = len - MACHINE[0] / 2 - 0.75; // before the queue pile
          return { ...c, ux, uz, start, run: end - start };
        })
        .filter((b) => b.run > 0.2),
    [conveyors],
  );

  const place = () => {
    const mesh = ref.current;
    if (!mesh) return;
    let k = 0;
    for (const b of belts) {
      const up = frames.get(b.upId);
      const down = frames.get(b.downId);
      const working = up && (up.state === 'process' || up.state === 'rework');
      const jammed =
        !working &&
        down &&
        ['breakdown', 'changeover', 'blocked'].includes(down.state) &&
        (down.queue ?? 0) > 0;
      const n = working
        ? Math.max(1, Math.min(STREAM_MAX, Math.round((up.output ?? 0) / 8)))
        : jammed
          ? STREAM_MAX
          : 0;
      const angle = Math.atan2(-b.uz, b.ux);
      for (let i = 0; i < n; i++) {
        const s = working
          ? b.start + (((i + phase.current) % n) / n) * b.run
          : b.start + b.run - i * Math.min(0.26, b.run / STREAM_MAX);
        dummy.position.set(b.from[0] + b.ux * s, BELT_TOP + h / 2, b.from[2] + b.uz * s);
        dummy.rotation.set(0, angle, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(k, dummy.matrix);
        // Further down the line, closer to the finished colour.
        mesh.setColorAt(k, tint.set(colors.muted).lerp(good, rank.get(b.upId) ?? 0));
        k++;
      }
    }
    mesh.count = k;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  };

  useLayoutEffect(() => {
    place();
    invalidate();
  });
  useFrame((_, delta) => {
    if (!moving) return;
    phase.current = (phase.current + delta * 0.8) % STREAM_MAX;
    place();
  });

  return (
    <instancedMesh ref={ref} args={[undefined, undefined, Math.max(1, belts.length * STREAM_MAX)]}>
      <ProductGeometry type={productType} />
      <meshStandardMaterial roughness={0.5} transparent={dim} opacity={dim ? 0.35 : 0.85} />
    </instancedMesh>
  );
}

/** Station places in the scene: queue in front, machine top, and the packer after the last. */
function stationPlaces(machines, dirs, stationIds, h) {
  const byId = new Map(machines.map((m) => [m.id, m.position]));
  return stationIds.map((id) => {
    const p = byId.get(id);
    if (!p) return null;
    const [dx, dz] = dirs.get(id) ?? [1, 0];
    const back = MACHINE[0] / 2 + 0.3;
    const ahead = MACHINE[0] / 2 + 0.9;
    return {
      queue: [p[0] - dx * back, h / 2, p[2] - dz * back],
      machine: [p[0], MACHINE[1] + 0.05 + h / 2, p[2]],
      exit: [p[0] + dx * ahead, BELT_TOP + h / 2, p[2] + dz * ahead],
      dir: [dx, dz],
    };
  });
}

/**
 * The followed (sampled) units moving from machine to machine: on top of the machine while
 * worked on, along the belt to the next one, back along an arc when sent for rework, then to
 * the packer, where the cases stack up as cartons. Units waiting in a queue are part of the
 * pile, so they are not drawn twice.
 */
function FlowUnits({ machines, dirs, units, productType, colors, dim }) {
  const ref = useRef();
  const cartons = useRef();
  const invalidate = useThree((st) => st.invalidate);
  const dummy = useMemo(() => new Object3D(), []);
  const tint = useMemo(() => new Color(), []);
  const [, , h] = shapeOf(productType);
  const places = useMemo(
    () => stationPlaces(machines, dirs, units.stationIds, h),
    [machines, dirs, units.stationIds, h],
  );
  const last = units.stationIds.length - 1;
  const exit = places[last]?.exit;
  const exitDir = useMemo(() => places[last]?.dir ?? [1, 0], [places, last]);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    let k = 0;
    for (const u of units.tracks) {
      if (k >= MAX_MOVING) break;
      if (u.to.at === 'queue' && u.frac >= 1 && u.id !== units.followId) continue; // in a pile
      const a = places[u.from.station]?.[u.from.at];
      const b = places[u.to.station]?.[u.to.at];
      if (!a || !b) continue;
      const lift = u.to.station < u.from.station ? Math.sin(Math.PI * u.frac) * 0.9 : 0;
      dummy.position.set(
        a[0] + (b[0] - a[0]) * u.frac,
        a[1] + (b[1] - a[1]) * u.frac + lift,
        a[2] + (b[2] - a[2]) * u.frac,
      );
      const s = u.id === units.followId ? 1.7 : 1.15;
      dummy.scale.set(s, s, s);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      mesh.setMatrixAt(k, dummy.matrix);
      mesh.setColorAt(k, unitColor(tint, colors, u.stage, last, u.rework));
      k++;
    }
    mesh.count = k;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

    const box = cartons.current;
    if (box && exit) {
      const n = Math.min(MAX_CARTONS, units.cases);
      const [dx, dz] = exitDir;
      for (let c = 0; c < n; c++) {
        const layer = Math.floor(c / 8);
        const col = c % 4;
        const row = Math.floor((c % 8) / 4);
        const ahead = 0.45 + row * (CARTON[0] + 0.04);
        const side = (col - 1.5) * (CARTON[2] + 0.04);
        dummy.position.set(
          exit[0] + dx * ahead - dz * side,
          CARTON[1] / 2 + layer * (CARTON[1] + 0.02),
          exit[2] + dz * ahead + dx * side,
        );
        dummy.scale.set(1, 1, 1);
        dummy.rotation.set(0, Math.atan2(-dz, dx), 0);
        dummy.updateMatrix();
        box.setMatrixAt(c, dummy.matrix);
      }
      box.count = n;
      box.instanceMatrix.needsUpdate = true;
    }
    invalidate();
  }, [units, places, last, exit, exitDir, colors, dummy, tint, invalidate]);

  return (
    <>
      <instancedMesh ref={ref} args={[undefined, undefined, MAX_MOVING]} castShadow>
        <ProductGeometry type={productType} />
        <meshStandardMaterial roughness={0.45} transparent={dim} opacity={dim ? 0.4 : 1} />
      </instancedMesh>
      <instancedMesh ref={cartons} args={[undefined, undefined, MAX_CARTONS]} castShadow>
        <boxGeometry args={CARTON} />
        <meshStandardMaterial
          color={colors.good}
          roughness={0.85}
          transparent={dim}
          opacity={dim ? 0.4 : 1}
        />
      </instancedMesh>
      {exit && (
        <Html
          position={[exit[0] + exitDir[0] * 0.7, 1.1, exit[2] + exitDir[1] * 0.7]}
          center
          distanceFactor={9}
          zIndexRange={[10, 0]}
        >
          <div className="pointer-events-none whitespace-nowrap rounded border bg-surface/90 px-1.5 py-0.5 font-mono text-2xs text-text">
            {units.cases.toLocaleString('en-IN')} cases
          </div>
        </Html>
      )}
    </>
  );
}

/**
 * One line: machines (state colour, breakdown sign), belts with products riding them, queue
 * piles, followed units and the packed cartons.
 * props: layout (sceneLayout), frames (Map id → { state, queue, output }), units (or null),
 * productType, colors, bottleneckId, selectedId, onSelect(id), animate (playing), dim.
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
  const dirs = useMemo(() => machineDirs(layout), [layout]);
  return (
    <>
      {layout.conveyors.map((c) => (
        <Conveyor key={c.id} from={c.from} to={c.to} color={colors.border} dim={dim} />
      ))}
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
      <QueuePiles
        machines={layout.machines}
        dirs={dirs}
        frames={frames}
        productType={productType}
        colors={colors}
        dim={dim}
      />
      <ConveyorStreams
        conveyors={layout.conveyors}
        frames={frames}
        productType={productType}
        colors={colors}
        moving={animate}
        dim={dim}
      />
      {units && (
        <FlowUnits
          machines={layout.machines}
          dirs={dirs}
          units={units}
          productType={productType}
          colors={colors}
          dim={dim}
        />
      )}
    </>
  );
}

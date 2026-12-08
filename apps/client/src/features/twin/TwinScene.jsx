import { useLayoutEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Grid, Html, OrbitControls } from '@react-three/drei';
import { Color, Object3D } from 'three';
import { stateColor } from './useTokenColors.js';

// The 3D scene (module 02). Loaded lazily, so Three.js stays out of the other pages' bundles.
// Everything is driven by props: the layout, the frame at the current moment and the bottleneck.

const MACHINE = [1.4, 0.7, 0.72];
const UNIT = 0.13;
const MAX_UNITS_SHOWN = 12;

function Machine({ m, frame, colors, bottleneck, selected, animate, onSelect }) {
  const halo = useRef();
  const state = frame?.state ?? 'idle';
  // Waiting machines are drawn in the muted tone, see-through, so they read as "not working"
  // on both themes; working machines take their cause colour.
  const color = stateColor(colors, state, colors.muted);
  const waiting = state === 'blocked' || state === 'starved' || state === 'idle';

  // The bottleneck's halo breathes while the twin is live (not under reduced motion).
  useFrame(({ clock }) => {
    if (!halo.current) return;
    const s = animate ? 1 + 0.05 * Math.sin(clock.elapsedTime * 2.4) : 1;
    halo.current.scale.set(s, 1, s);
    halo.current.material.opacity = animate ? 0.8 + 0.2 * Math.sin(clock.elapsedTime * 2.4) : 0.9;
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
          transparent={waiting}
          opacity={waiting ? 0.4 : 1}
        />
      </mesh>
      {/* Status strip on top: the machine's own state colour, brighter. */}
      <mesh position={[0, MACHINE[1] + 0.02, 0]}>
        <boxGeometry args={[MACHINE[0] * 0.9, 0.04, MACHINE[2] * 0.25]} />
        <meshBasicMaterial color={waiting ? colors.muted : color} />
      </mesh>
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
        <div
          className={
            'pointer-events-none whitespace-nowrap rounded border bg-surface/90 px-1.5 py-0.5 text-center font-mono text-2xs leading-tight text-text' +
            (bottleneck ? ' border-bottleneck' : '')
          }
        >
          {m.code}
        </div>
      </Html>
    </group>
  );
}

/** All queued units of all machines as one instanced mesh, stacked in front of each machine. */
function QueueUnits({ machines, frames, color }) {
  const ref = useRef();
  const invalidate = useThree((st) => st.invalidate);
  const dummy = useMemo(() => new Object3D(), []);
  const max = machines.length * MAX_UNITS_SHOWN;
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    let k = 0;
    for (const m of machines) {
      const q = Math.min(MAX_UNITS_SHOWN, Math.round(frames.get(m.id)?.queue ?? 0));
      const [x, , z] = m.position;
      for (let u = 0; u < q; u++) {
        const col = u % 3;
        const layer = Math.floor(u / 6);
        const row = Math.floor((u % 6) / 3);
        dummy.position.set(
          x - MACHINE[0] / 2 - 0.22 - row * (UNIT + 0.03),
          UNIT / 2 + layer * (UNIT + 0.02),
          z + (col - 1) * (UNIT + 0.04),
        );
        dummy.updateMatrix();
        mesh.setMatrixAt(k++, dummy.matrix);
      }
    }
    mesh.count = k;
    mesh.instanceMatrix.needsUpdate = true;
    invalidate();
  }, [machines, frames, dummy, invalidate]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, Math.max(max, 1)]} castShadow>
      <boxGeometry args={[UNIT, UNIT, UNIT]} />
      <meshStandardMaterial color={color} roughness={0.5} />
    </instancedMesh>
  );
}

const MAX_FLOW_UNITS = 400;
const MAX_CARTONS = 48;
const CARTON = [0.3, 0.2, 0.24];

/** Station places in the scene: queue in front, machine top, and the packer after the last. */
function stationPlaces(machines, stationIds) {
  const byId = new Map(machines.map((m) => [m.id, m.position]));
  const pos = stationIds.map((id) => byId.get(id) ?? null);
  return pos.map((p, i) => {
    if (!p) return null;
    const other = pos[i - 1] ?? pos[i + 1];
    let dx = 1;
    let dz = 0;
    if (other) {
      const sign = pos[i - 1] ? 1 : -1;
      dx = (p[0] - other[0]) * sign;
      dz = (p[2] - other[2]) * sign;
      const len = Math.hypot(dx, dz) || 1;
      dx /= len;
      dz /= len;
    }
    const back = MACHINE[0] / 2 + 0.35;
    const ahead = MACHINE[0] / 2 + 0.9;
    return {
      queue: [p[0] - dx * back, UNIT / 2 + 0.1, p[2] - dz * back],
      machine: [p[0], MACHINE[1] + 0.12, p[2]],
      exit: [p[0] + dx * ahead, UNIT / 2 + 0.1, p[2] + dz * ahead],
    };
  });
}

/**
 * Tracked units travelling through the line (one instanced mesh, a colour per unit: raw,
 * in progress, sent back for rework, going to packing) and the packed cases stacked as cartons
 * after the last machine.
 */
function FlowUnits({ machines, units, colors }) {
  const ref = useRef();
  const cartons = useRef();
  const invalidate = useThree((st) => st.invalidate);
  const dummy = useMemo(() => new Object3D(), []);
  const tint = useMemo(() => new Color(), []);
  const places = useMemo(
    () => stationPlaces(machines, units.stationIds),
    [machines, units.stationIds],
  );
  const last = units.stationIds.length - 1;
  const exit = places[last]?.exit;

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    let k = 0;
    for (const u of units.tracks) {
      if (k >= MAX_FLOW_UNITS) break;
      const a = places[u.from.station]?.[u.from.at];
      const b = places[u.to.station]?.[u.to.at];
      if (!a || !b) continue;
      const lift = u.to.station < u.from.station ? Math.sin(Math.PI * u.frac) * 0.8 : 0;
      const jitter = ((u.id / 10) % 5) * 0.05 - 0.1;
      dummy.position.set(
        a[0] + (b[0] - a[0]) * u.frac,
        a[1] + (b[1] - a[1]) * u.frac + lift,
        a[2] + (b[2] - a[2]) * u.frac + (u.to.at === 'queue' ? jitter : 0),
      );
      const s = u.id === units.followId ? 1.8 : 1;
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      mesh.setMatrixAt(k, dummy.matrix);
      const color = u.rework
        ? colors['cause-rework']
        : u.stage > last
          ? colors.good
          : u.stage === 0
            ? colors.muted
            : colors.text;
      mesh.setColorAt(k, tint.set(color));
      k++;
    }
    mesh.count = k;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;

    const box = cartons.current;
    if (box && exit) {
      const n = Math.min(MAX_CARTONS, units.cases);
      for (let c = 0; c < n; c++) {
        const layer = Math.floor(c / 8);
        const col = c % 4;
        const row = Math.floor((c % 8) / 4);
        dummy.position.set(
          exit[0] + 0.45 + row * (CARTON[0] + 0.04),
          CARTON[1] / 2 + layer * (CARTON[1] + 0.02),
          exit[2] + (col - 1.5) * (CARTON[2] + 0.04),
        );
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        box.setMatrixAt(c, dummy.matrix);
      }
      box.count = n;
      box.instanceMatrix.needsUpdate = true;
    }
    invalidate();
  }, [units, places, last, exit, colors, dummy, tint, invalidate]);

  return (
    <>
      <instancedMesh ref={ref} args={[undefined, undefined, MAX_FLOW_UNITS]}>
        <boxGeometry args={[UNIT * 0.8, UNIT * 0.8, UNIT * 0.8]} />
        <meshStandardMaterial roughness={0.5} />
      </instancedMesh>
      <instancedMesh ref={cartons} args={[undefined, undefined, MAX_CARTONS]} castShadow>
        <boxGeometry args={CARTON} />
        <meshStandardMaterial color={colors.good} roughness={0.85} />
      </instancedMesh>
      {exit && (
        <Html
          position={[exit[0] + 0.6, 1.1, exit[2]]}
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

function Conveyor({ from, to, color }) {
  const dx = to[0] - from[0];
  const dz = to[2] - from[2];
  const len = Math.max(0.1, Math.hypot(dx, dz) - MACHINE[0]);
  const angle = Math.atan2(-dz, dx);
  return (
    <mesh position={[(from[0] + to[0]) / 2, 0.08, (from[2] + to[2]) / 2]} rotation={[0, angle, 0]}>
      <boxGeometry args={[len, 0.06, 0.34]} />
      <meshStandardMaterial color={color} roughness={0.8} />
    </mesh>
  );
}

function Buffer({ b, color }) {
  const [x, , z] = b.position;
  return (
    <mesh position={[x, 0.06, z]}>
      <boxGeometry args={[1.2, 0.12, 0.8]} />
      <meshStandardMaterial color={color} roughness={0.9} transparent opacity={0.5} />
    </mesh>
  );
}

/**
 * props: layout (sceneLayout), frames (Map id → { state, queue }), bottleneckId, selectedId,
 * onSelect(id), colors (useTokenColors), animate (live glow on), label (accessible summary),
 * units (tracked units and cases at this moment; replaces the queue cubes when given).
 */
export default function TwinScene({
  layout,
  frames,
  bottleneckId,
  selectedId,
  onSelect,
  colors,
  animate,
  label,
  units,
}) {
  // Room after the last machine for the packed cartons.
  const span = Math.max(layout.size[0] + 3, layout.size[1] * 1.6, 6);
  const centreX = 1.2; // look a little right of the line's centre, at the carton stack too
  const bg = useMemo(() => new Color(colors.bg), [colors.bg]);
  return (
    <Canvas
      shadows
      dpr={[1, 2]}
      frameloop={animate ? 'always' : 'demand'}
      camera={{ position: [centreX, span * 0.55, span * 0.62], fov: 38 }}
      onPointerMissed={() => onSelect?.(null)}
      aria-label={label}
      role="img"
    >
      <primitive attach="background" object={bg} />
      <ambientLight intensity={0.65} />
      <directionalLight position={[4, 8, 5]} intensity={1.1} castShadow />
      <Grid
        position={[0, 0, 0]}
        args={[span * 2, span * 2]}
        cellSize={0.2}
        sectionSize={1}
        cellColor={colors.border}
        sectionColor={colors.border}
        fadeDistance={span * 1.6}
        infiniteGrid
      />
      {layout.conveyors.map((c) => (
        <Conveyor key={c.id} from={c.from} to={c.to} color={colors.border} />
      ))}
      {layout.buffers.map((b) => (
        <Buffer key={b.id} b={b} color={colors.muted} />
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
          onSelect={onSelect}
        />
      ))}
      {units ? (
        <FlowUnits machines={layout.machines} units={units} colors={colors} />
      ) : (
        <QueueUnits machines={layout.machines} frames={frames} color={colors.muted} />
      )}
      <OrbitControls
        makeDefault
        target={[centreX, 0, 0]}
        enablePan
        maxPolarAngle={Math.PI / 2.2}
        minDistance={2}
        maxDistance={span * 2.5}
      />
    </Canvas>
  );
}

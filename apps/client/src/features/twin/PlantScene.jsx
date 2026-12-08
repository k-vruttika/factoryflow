import { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Grid, Html, OrbitControls } from '@react-three/drei';
import { Color, Vector3 } from 'three';
import { LineContent } from './LineScene.jsx';

// The whole factory floor (3D Factory page): every line side by side, each playing its own
// run on the same clock. The selected line is in focus (the camera glides to it); the others
// stay visible, dimmed. Clicking another line, or its name, selects it.

const cameraGoal = (row, width) => {
  const span = Math.max(width + 5, 8);
  const target = new Vector3(0.8, 0, row.z - 0.6);
  return { target, position: new Vector3(0.8, span * 0.52, row.z + span * 0.66), span };
};

/** Moves the camera to the selected line when it changes; the user can orbit freely after. */
function CameraRig({ goal, reduceMotion }) {
  const controls = useThree((s) => s.controls);
  const camera = useThree((s) => s.camera);
  const invalidate = useThree((s) => s.invalidate);
  const moving = useRef(null);
  useEffect(() => {
    moving.current = goal;
    invalidate();
  }, [goal, invalidate]);
  useFrame(() => {
    const g = moving.current;
    if (!g || !controls) return;
    const k = reduceMotion ? 1 : 0.08;
    controls.target.lerp(g.target, k);
    camera.position.lerp(g.position, k);
    controls.update();
    const done =
      controls.target.distanceTo(g.target) < 0.01 && camera.position.distanceTo(g.position) < 0.01;
    if (done) moving.current = null;
    else invalidate();
  });
  return null;
}

/**
 * props: lines [{ id, name, subtitle, layout, frames, units, productType, bottleneckId }],
 * selectedLineId, onSelectLine(id), selectedId (machine of the selected line), onSelect(id),
 * colors, animate (playing), reduceMotion, label.
 */
export default function PlantScene({
  lines,
  selectedLineId,
  onSelectLine,
  selectedId,
  onSelect,
  colors,
  animate,
  reduceMotion,
  placement,
  label,
}) {
  const bg = useMemo(() => new Color(colors.bg), [colors.bg]);
  const index = Math.max(
    0,
    lines.findIndex((l) => l.id === selectedLineId),
  );
  const row = placement.rows[index] ?? { z: 0 };
  const goal = useMemo(
    () => cameraGoal(row, lines[index]?.layout.size[0] ?? 8),
    // A new goal only when another line is chosen (or the floor changes).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [row.z, index, lines.length],
  );
  const floor = Math.max(placement.width, placement.depth) + 8;

  return (
    <Canvas
      shadows
      dpr={[1, 2]}
      frameloop={animate ? 'always' : 'demand'}
      camera={{ position: goal.position.toArray(), fov: 38 }}
      onPointerMissed={() => onSelect?.(null)}
      aria-label={label}
      role="img"
    >
      <primitive attach="background" object={bg} />
      <ambientLight intensity={0.65} />
      <directionalLight position={[4, 10, 6]} intensity={1.1} castShadow />
      <Grid
        position={[0, 0, 0]}
        args={[floor * 2, floor * 2]}
        cellSize={0.2}
        sectionSize={1}
        cellColor={colors.border}
        sectionColor={colors.border}
        fadeDistance={floor * 1.4}
        infiniteGrid
      />
      {lines.map((l, i) => {
        const z = placement.rows[i]?.z ?? 0;
        const focused = l.id === selectedLineId;
        const first = l.layout.machines.reduce(
          (a, m) => (m.position[0] < a[0] ? m.position : a),
          [Infinity, 0, 0],
        );
        return (
          <group key={l.id} position={[0, 0, z]}>
            <LineContent
              layout={l.layout}
              frames={l.frames}
              units={l.units}
              productType={l.productType}
              colors={colors}
              bottleneckId={l.bottleneckId}
              selectedId={focused ? selectedId : null}
              onSelect={(id) => (focused ? onSelect?.(id) : onSelectLine(l.id))}
              animate={animate}
              dim={!focused}
            />
            <Html
              position={[first[0], 1.75, first[2]]}
              center
              distanceFactor={10}
              zIndexRange={[20, 0]}
            >
              <button
                type="button"
                onClick={() => onSelectLine(l.id)}
                aria-pressed={focused}
                className={
                  'whitespace-nowrap rounded border px-2 py-1 text-left text-xs ' +
                  (focused
                    ? 'border-text bg-surface text-text'
                    : 'bg-surface/80 text-muted hover:text-text')
                }
              >
                <span className="block font-semibold">{l.name}</span>
                {l.subtitle && <span className="block text-2xs">{l.subtitle}</span>}
              </button>
            </Html>
          </group>
        );
      })}
      <OrbitControls
        makeDefault
        enablePan
        maxPolarAngle={Math.PI / 2.2}
        minDistance={2}
        maxDistance={floor * 2.2}
      />
      <CameraRig goal={goal} reduceMotion={reduceMotion} />
    </Canvas>
  );
}

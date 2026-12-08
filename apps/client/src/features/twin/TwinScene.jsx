import { useMemo } from 'react';
import { Canvas } from '@react-three/fiber';
import { Grid, OrbitControls } from '@react-three/drei';
import { Color } from 'three';
import { LineContent } from './LineScene.jsx';

// The 3D scene of one line (module 02). Loaded lazily, so Three.js stays out of the other
// pages' bundles. Everything is driven by props: the layout, the frame at the current moment
// and the bottleneck.

/**
 * props: layout (sceneLayout), frames (Map id → { state, queue, output }), bottleneckId,
 * selectedId, onSelect(id), colors (useTokenColors), animate (playing), label (accessible
 * summary), units (followed units and cases at this moment, or null), productType.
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
  productType,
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
      <LineContent
        layout={layout}
        frames={frames}
        units={units}
        productType={productType}
        colors={colors}
        bottleneckId={bottleneckId}
        selectedId={selectedId}
        onSelect={onSelect}
        animate={animate}
      />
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

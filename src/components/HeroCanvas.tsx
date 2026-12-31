import { useMemo, useRef } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Edges, Environment, Html, Lightformer, OrbitControls, RoundedBox } from '@react-three/drei';
import * as THREE from 'three';

const LANES = [1.25, 0, -1.25];
const GATES = [-0.6, -0.2, 0.2, 0.6];
const TOOL_NAMES = ['UPI ₹', 'Email', 'Files'];

function GlassGate({
  x,
  index,
  active,
  coarse,
  reducedMotion,
}: {
  x: number;
  index: number;
  active: boolean;
  coarse: boolean;
  reducedMotion: boolean;
}) {
  const ref = useRef<THREE.Group>(null);
  useFrame((state) => {
    if (!ref.current || reducedMotion) return;
    ref.current.position.y = Math.sin(state.clock.elapsedTime * 0.9 + index * 0.7) * 0.035;
  });

  return (
    <group ref={ref} position={[x, 0, 0]}>
      <RoundedBox args={[0.09, 2.85, 2.05]} radius={0.04} smoothness={coarse ? 1 : 3}>
        <meshPhysicalMaterial
          color={active ? '#dcffe8' : '#f2fff7'}
          transmission={0.92}
          thickness={0.85}
          roughness={0.06}
          ior={1.46}
          clearcoat={1}
          clearcoatRoughness={0.04}
          attenuationColor="#16A34A"
          attenuationDistance={3.2}
          transparent
          opacity={0.96}
        />
        <Edges scale={1.005} threshold={15} color={active ? '#16A34A' : '#86efac'} />
      </RoundedBox>
      <mesh position={[0, -1.3, 1.03]}>
        <boxGeometry args={[0.04, 0.04, 0.04]} />
        <meshStandardMaterial
          color="#16A34A"
          emissive="#16A34A"
          emissiveIntensity={active ? 2.4 : 0.8}
        />
      </mesh>
    </group>
  );
}

function AgentNode({ coarse, reducedMotion }: { coarse: boolean; reducedMotion: boolean }) {
  const ring = useRef<THREE.Mesh>(null);
  const core = useRef<THREE.Mesh>(null);
  useFrame((state, delta) => {
    if (reducedMotion) return;
    if (ring.current) ring.current.rotation.z += delta * 0.35;
    if (core.current) {
      core.current.rotation.y += delta * 0.25;
      core.current.position.y = Math.sin(state.clock.elapsedTime * 1.1) * 0.04;
    }
  });

  return (
    <group position={[-3.25, 0, 0]}>
      <mesh ref={core}>
        <icosahedronGeometry args={[0.56, coarse ? 1 : 2]} />
        <meshPhysicalMaterial
          color="#ffffff"
          roughness={0.22}
          metalness={0.05}
          clearcoat={0.8}
          transmission={0.35}
          thickness={0.6}
        />
        <Edges color="#0F172A" threshold={20} />
      </mesh>
      <mesh ref={ring} rotation={[Math.PI / 2.4, 0, 0]}>
        <torusGeometry args={[0.82, 0.022, coarse ? 6 : 10, coarse ? 28 : 48]} />
        <meshStandardMaterial color="#0F172A" />
      </mesh>
      <Html position={[0, -1.05, 0]} center distanceFactor={9} style={{ pointerEvents: 'none' }}>
        <span className="whitespace-nowrap rounded-full border border-white/90 bg-white/80 px-2.5 py-1 text-[11px] font-medium text-ink backdrop-blur-md sm:text-xs">
          AI Agent
        </span>
      </Html>
    </group>
  );
}

function ToolNode({ y, name, coarse }: { y: number; name: string; coarse: boolean }) {
  return (
    <group position={[3.25, y, 0]}>
      <RoundedBox args={[0.82, 0.62, 0.62]} radius={0.1} smoothness={coarse ? 1 : 2}>
        <meshPhysicalMaterial
          color="#f8fafc"
          transmission={0.72}
          thickness={0.5}
          roughness={0.12}
          clearcoat={0.9}
          attenuationColor="#16A34A"
          attenuationDistance={4}
        />
        <Edges color="#16A34A" threshold={15} />
      </RoundedBox>
      <Html position={[0.85, 0, 0]} center distanceFactor={9} style={{ pointerEvents: 'none' }}>
        <span className="whitespace-nowrap rounded-full border border-white/90 bg-white/85 px-2.5 py-1 text-[11px] font-medium text-ink backdrop-blur-md sm:text-xs">
          {name}
        </span>
      </Html>
    </group>
  );
}

interface PacketSpec {
  lane: number;
  poisoned: boolean;
  phase: number;
  speed: number;
}

const PACKETS: PacketSpec[] = [
  { lane: 0, poisoned: false, phase: 0.05, speed: 0.22 },
  { lane: 1, poisoned: true, phase: 0.12, speed: 0.26 },
  { lane: 2, poisoned: false, phase: 0.34, speed: 0.2 },
  { lane: 0, poisoned: false, phase: 0.58, speed: 0.23 },
  { lane: 1, poisoned: false, phase: 0.74, speed: 0.21 },
  { lane: 2, poisoned: true, phase: 0.46, speed: 0.25 },
];
const POISONED_PACKETS = PACKETS.filter((p) => p.poisoned);

function PipelinePackets({ coarse, reducedMotion }: { coarse: boolean; reducedMotion: boolean }) {
  const packetRefs = useRef<Array<THREE.Mesh | null>>([]);
  const sparkRefs = useRef<Array<THREE.Mesh | null>>([]);
  const impactX = -0.78;
  const segments = coarse ? 10 : 18;

  useFrame((state) => {
    if (reducedMotion) return;
    const t = state.clock.elapsedTime;

    PACKETS.forEach((p, i) => {
      const mesh = packetRefs.current[i];
      if (!mesh) return;
      const cycle = (t * p.speed + p.phase) % 1;
      const baseY = LANES[p.lane];
      if (p.poisoned && cycle > 0.56) {
        const d = (cycle - 0.56) / 0.44;
        mesh.position.set(impactX - d * 1.5, baseY + d * (p.lane === 2 ? -1.5 : 1.5), d * 0.9);
        mesh.scale.setScalar(Math.max(0.01, 1 - d));
      } else {
        const approach = p.poisoned ? cycle / 0.56 : cycle;
        const x = -3.0 + approach * (p.poisoned ? impactX + 3.0 : 6.15);
        mesh.position.set(x, baseY, Math.sin(cycle * Math.PI * 2 + i) * 0.045);
        mesh.scale.setScalar(1);
      }
    });

    const poisonedPhases = POISONED_PACKETS.map((p) => (t * p.speed + p.phase) % 1);
    sparkRefs.current.forEach((mesh, idx) => {
      if (!mesh) return;
      const laneIndex = Math.floor(idx / 4);
      const sparkIndex = idx % 4;
      const phase = poisonedPhases[laneIndex];
      const active = phase > 0.54 && phase < 0.72;
      const d = active ? (phase - 0.54) / 0.18 : 0;
      const angle = (sparkIndex / 4) * Math.PI * 2 + laneIndex;
      const lane = POISONED_PACKETS[laneIndex].lane;
      mesh.position.set(
        impactX - Math.cos(angle) * d * 0.42,
        LANES[lane] + Math.sin(angle) * d * 0.42,
        Math.sin(angle * 2) * d * 0.28,
      );
      mesh.scale.setScalar(active ? (1 - d) * 1.4 : 0.001);
    });
  });

  return (
    <group>
      {PACKETS.map((p, i) => (
        <mesh
          key={i}
          ref={(el) => {
            packetRefs.current[i] = el;
          }}
          position={[reducedMotion ? (p.poisoned ? -1.4 : p.lane === 0 ? 1.6 : 2.4) : -3, LANES[p.lane], 0]}
        >
          <sphereGeometry args={[0.115, segments, segments]} />
          <meshStandardMaterial
            color={p.poisoned ? '#DC2626' : '#16A34A'}
            emissive={p.poisoned ? '#DC2626' : '#16A34A'}
            emissiveIntensity={1.25}
            roughness={0.25}
          />
        </mesh>
      ))}
      {Array.from({ length: 8 }, (_, idx) => (
        <mesh
          key={`spark-${idx}`}
          ref={(el) => {
            sparkRefs.current[idx] = el;
          }}
          position={[impactX, 0, 0]}
          scale={reducedMotion && idx < 4 ? 0.55 : 0.001}
        >
          <sphereGeometry args={[0.045, 6, 6]} />
          <meshBasicMaterial color="#DC2626" />
        </mesh>
      ))}
    </group>
  );
}

function PipelineBounds() {
  const lanes = useMemo(
    () =>
      LANES.map((y) => (
        <mesh key={y} position={[0, y, -0.02]}>
          <boxGeometry args={[6.5, 0.012, 0.012]} />
          <meshBasicMaterial color="#0F172A" transparent opacity={0.1} />
        </mesh>
      )),
    [],
  );
  return <group>{lanes}</group>;
}

export default function HeroCanvas({
  coarse,
  reducedMotion,
  activeLayer,
  interactActive,
}: {
  coarse: boolean;
  reducedMotion: boolean;
  activeLayer: number | null;
  interactActive: boolean;
}) {
  return (
    <Canvas
      dpr={[1, 2]}
      frameloop={reducedMotion ? 'demand' : 'always'}
      camera={{ position: [0, 0.8, 8.4], fov: 38 }}
      gl={{ antialias: !coarse, alpha: true, powerPreference: 'high-performance' }}
    >
      <ambientLight intensity={1.15} />
      <directionalLight position={[4, 6, 6]} intensity={1.5} color="#ffffff" />
      <directionalLight position={[-5, -2, 3]} intensity={0.55} color="#bbf7d0" />
      <Environment resolution={coarse ? 32 : 64}>
        <Lightformer form="rect" intensity={2.4} color="#ffffff" scale={[8, 4, 1]} position={[0, 4, 4]} />
        <Lightformer form="rect" intensity={1.4} color="#dcfce7" scale={[6, 3, 1]} position={[-4, -1, 2]} />
        {!coarse && (
          <Lightformer form="circle" intensity={1.6} color="#fef3c7" scale={[3, 3, 1]} position={[4, 1, 2]} />
        )}
      </Environment>
      <group rotation={[0.08, -0.06, 0]}>
        <PipelineBounds />
        <AgentNode coarse={coarse} reducedMotion={reducedMotion} />
        {GATES.map((x, index) => (
          <GlassGate
            key={x}
            x={x}
            index={index}
            active={activeLayer === index}
            coarse={coarse}
            reducedMotion={reducedMotion}
          />
        ))}
        {LANES.map((y, i) => (
          <ToolNode key={TOOL_NAMES[i]} y={y} name={TOOL_NAMES[i]} coarse={coarse} />
        ))}
        <PipelinePackets coarse={coarse} reducedMotion={reducedMotion} />
      </group>
      {interactActive && (
        <OrbitControls
          enablePan={false}
          enableZoom={false}
          enableDamping={!reducedMotion}
          minPolarAngle={Math.PI / 3}
          maxPolarAngle={(Math.PI * 2) / 3}
          minAzimuthAngle={-0.55}
          maxAzimuthAngle={0.55}
        />
      )}
    </Canvas>
  );
}

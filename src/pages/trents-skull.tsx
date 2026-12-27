import Head from "next/head";
import React, { useEffect, useRef, useState } from "react";
import { Literata } from "@next/font/google";
import styles from "@/styles/TrentsSkull.module.css";

const literata = Literata({ subsets: ["latin"], weight: ["400", "600"] });

type Part = "both" | "cap" | "base" | "brain";
type Viewer = {
  show: (part: Part) => void;
  shownPart: () => Part;
  lift: (amount: number) => void;
  separateBrain: (amount: number) => void;
  spin: (on: boolean) => void;
  showBrain: (on: boolean) => Promise<void>;
  reset: () => void;
  dispose: () => void;
};

const START_LIFT = 0;
const BRAIN_LIFT = 100;
const VIEWS: Record<Part, { elevation: number; turn: number; distance: number }> = {
  both: { elevation: -0.46, turn: -0.35, distance: 470 },
  cap: { elevation: -0.45, turn: -0.62, distance: 380 },
  base: { elevation: 0.85, turn: -0.62, distance: 380 },
  brain: { elevation: 0.5, turn: -0.62, distance: 450 },
};
const PARTS: { id: "cap" | "base"; label: string }[] = [
  { id: "cap", label: "Cap" },
  { id: "base", label: "Base" },
];
const SLIDER_LABELS: Record<Part, string> = {
  both: "Lift cap",
  cap: "Lower brain",
  base: "Lift brain",
  brain: "Lift brain",
};

// three.js r128, pinned by hash so a changed file is refused. Order matters.
const LIBRARIES = [
  {
    src: "https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js",
    integrity: "sha384-CI3ELBVUz9XQO+97x6nwMDPosPR5XvsxW2ua7N1Xeygeh1IxtgqtCkGfQY9WWdHu",
  },
  {
    src: "https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/controls/OrbitControls.js",
    integrity: "sha384-wagZhIFgY4hD+7awjQjR4e2E294y6J2HSnd8eTNc15ZubTeQeVRZwhQJ+W6hnBsf",
  },
];

let librariesLoading: Promise<void> | null = null;

function loadScript({ src, integrity }: { src: string; integrity: string }) {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.integrity = integrity;
    script.crossOrigin = "anonymous";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Could not load ${src}`));
    document.head.appendChild(script);
  });
}

function loadLibraries() {
  if (!librariesLoading) {
    librariesLoading = loadScript(LIBRARIES[0]).then(() => loadScript(LIBRARIES[1]));
    librariesLoading.catch(() => { librariesLoading = null; });
  }
  return librariesLoading;
}

async function loadModel(name: "cap" | "base" | "brain", signal?: AbortSignal) {
  const response = await fetch(`/models/trents-skull/${name}.bin`, { signal });
  if (!response.ok) throw new Error(`Could not load ${name}: ${response.status}`);
  return response.arrayBuffer();
}

function buildGeometry(THREE: any, buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  const [vertexCount, faceCount] = Array.from(new Uint32Array(buffer, 0, 2));
  const packed = new Int16Array(buffer, 8, vertexCount * 3);
  const positions = new Float32Array(vertexCount * 3);
  const colors = new Float32Array(vertexCount * 3);
  const corners = new Uint32Array(faceCount * 3);

  let offset = 8 + vertexCount * 6;
  for (let i = 0; i < vertexCount; i++) {
    // Turn to y up, with the face toward the viewer.
    positions[i * 3] = packed[i * 3] * 0.005;
    positions[i * 3 + 1] = packed[i * 3 + 2] * 0.005;
    positions[i * 3 + 2] = -packed[i * 3 + 1] * 0.005;
    // The shade darkens crevices.
    const shade = Math.pow(bytes[offset + i] / 255, 1.3);
    colors[i * 3] = 0.3 + 0.7 * shade;
    colors[i * 3 + 1] = 0.2 + 0.8 * shade;
    colors[i * 3 + 2] = 0.15 + 0.85 * shade;
  }
  offset += vertexCount;
  for (let i = 0; i < corners.length; i++, offset += 3) {
    corners[i] = bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  geometry.setIndex(new THREE.BufferAttribute(corners, 1));
  geometry.computeVertexNormals();
  return geometry;
}

// Easter Egg
const EGG_RADIUS = 13;
const EGG_HALF_LENGTH = 17;
const EGG_GRAVITY = 900;
const EGG_BOUNCE = 0.29;
const EGG_STAY_SECONDS = 10;
const EGG_FADE_SECONDS = 1;
const MAX_EGGS = 30;
const EGG_COLORS = [0xf6f1e7, 0xb9794f, 0xa9c9c4];

const CELL = 3;
const GRID = 90;

type HeightMap = { heights: Float32Array; bottom: number };
type Surface = { map: HeightMap; mesh: any };
type Egg = { mesh: any; velocity: any; age: number };

// For each spot seen from above, how low the center of an egg can get before it touches.
function buildHeightMap(geometry: any): HeightMap {
  const positions: Float32Array = geometry.attributes.position.array;
  const tops = new Float32Array(GRID * GRID).fill(-Infinity);
  let bottom = Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const column = Math.round(positions[i] / CELL) + GRID / 2;
    const row = Math.round(positions[i + 2] / CELL) + GRID / 2;
    bottom = Math.min(bottom, positions[i + 1]);
    if (column < 0 || row < 0 || column >= GRID || row >= GRID) continue;
    const cell = row * GRID + column;
    tops[cell] = Math.max(tops[cell], positions[i + 1]);
  }

  const heights = new Float32Array(GRID * GRID).fill(-Infinity);
  const reach = Math.floor(EGG_RADIUS / CELL);
  for (let row = reach; row < GRID - reach; row++) {
    for (let column = reach; column < GRID - reach; column++) {
      let height = -Infinity;
      for (let dr = -reach; dr <= reach; dr++) {
        for (let dc = -reach; dc <= reach; dc++) {
          const rise = EGG_RADIUS * EGG_RADIUS - (dr * dr + dc * dc) * CELL * CELL;
          if (rise < 0) continue;
          height = Math.max(height, tops[(row + dr) * GRID + column + dc] + Math.sqrt(rise));
        }
      }
      heights[row * GRID + column] = height;
    }
  }
  return { heights, bottom };
}

function heightAt({ heights }: HeightMap, x: number, z: number) {
  const column = Math.round(x / CELL) + GRID / 2;
  const row = Math.round(z / CELL) + GRID / 2;
  if (column < 0 || row < 0 || column >= GRID || row >= GRID) return -Infinity;
  return heights[row * GRID + column];
}

function createEggs(THREE: any, scene: any) {
  const surfaces: Surface[] = [];
  const eggs: Egg[] = [];
  const up = new THREE.Vector3(0, 1, 0);

  const geometry = new THREE.SphereGeometry(1, 32, 24);
  const points = geometry.attributes.position;
  for (let i = 0; i < points.count; i++) {
    const y = points.getY(i);
    const width = EGG_RADIUS * (1 - 0.15 * y);
    points.setXYZ(i, points.getX(i) * width, y * EGG_HALF_LENGTH, points.getZ(i) * width);
  }
  geometry.computeVertexNormals();

  // There is no floor: beside the skull this is -Infinity, so eggs drop out of view.
  const groundAt = (x: number, y: number, z: number) => {
    let ground = -Infinity;
    for (const { mesh, map } of surfaces) {
      // An egg below a lifted cap is not touching it.
      if (!mesh.visible || y < map.bottom + mesh.position.y - EGG_RADIUS) continue;
      ground = Math.max(ground, heightAt(map, x, z) + mesh.position.y);
    }
    return ground;
  };

  const remove = (index: number) => {
    const [egg] = eggs.splice(index, 1);
    scene.remove(egg.mesh);
    egg.mesh.material.dispose();
  };

  const move = ({ mesh, velocity }: Egg, dt: number) => {
    const { position, quaternion } = mesh;
    velocity.y -= EGG_GRAVITY * dt;
    // Slow sideways travel, more so further out, so eggs stay near the skull and in view.
    const drag = Math.exp(-(Math.hypot(position.x, position.z) > 95 ? 6 : 1) * dt);
    velocity.x *= drag;
    velocity.z *= drag;
    position.addScaledVector(velocity, dt);

    const ground = groundAt(position.x, position.y, position.z);
    if (position.y > ground + 0.5) {
      const speed = velocity.length();
      const axis = new THREE.Vector3(velocity.z + 60, 0, -velocity.x + 20).normalize();
      quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(axis, Math.min(speed / 60, 4) * dt));
      return;
    }

    const nearby = (dx: number, dz: number) =>
      Math.max(groundAt(position.x + dx, position.y, position.z + dz), position.y - EGG_RADIUS * 2);
    const slope = (dx: number, dz: number) => nearby(dx, dz) - nearby(-dx, -dz);
    const normal = new THREE.Vector3(-slope(CELL, 0), CELL * 2, -slope(0, CELL)).normalize();
    const depth = Math.max(0, (ground - position.y) * normal.y);
    position.addScaledVector(normal, Math.min(depth, 5));

    const impact = velocity.dot(normal);
    if (impact < 0) velocity.addScaledVector(normal, -impact * (impact < -60 ? 1 + EGG_BOUNCE : 1));
    velocity.multiplyScalar(Math.exp(-0.5 * dt));

    // Roll with the ground, and tip over onto one side.
    const speed = velocity.length();
    if (speed > 1) {
      const axis = new THREE.Vector3().crossVectors(normal, velocity).normalize();
      quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(axis, (speed / EGG_RADIUS) * dt));
    }
    const long = up.clone().applyQuaternion(quaternion);
    const flat = long.clone().addScaledVector(normal, -long.dot(normal));
    if (flat.lengthSq() > 0.001) {
      const tip = new THREE.Quaternion().setFromUnitVectors(long, flat.normalize());
      quaternion.premultiply(new THREE.Quaternion().slerp(tip, Math.min(1, dt * 7)));
    }
  };

  const separate = () => {
    for (let i = 0; i < eggs.length; i++) {
      for (let j = i + 1; j < eggs.length; j++) {
        const a = eggs[i];
        const b = eggs[j];
        const gap = b.mesh.position.clone().sub(a.mesh.position);
        const distance = gap.length();
        if (distance >= EGG_RADIUS * 2 || distance === 0) continue;
        gap.divideScalar(distance);
        a.mesh.position.addScaledVector(gap, (distance - EGG_RADIUS * 2) / 2);
        b.mesh.position.addScaledVector(gap, (EGG_RADIUS * 2 - distance) / 2);
        const closing = b.velocity.clone().sub(a.velocity).dot(gap);
        if (closing >= 0) continue;
        a.velocity.addScaledVector(gap, closing * 0.7);
        b.velocity.addScaledVector(gap, -closing * 0.7);
      }
    }
  };

  return {
    landOn: (mesh: any) => { surfaces.push({ mesh, map: buildHeightMap(mesh.geometry) }); },
    drop: () => {
      if (eggs.length >= MAX_EGGS) remove(0);
      const material = new THREE.MeshStandardMaterial({
        color: new THREE.Color(EGG_COLORS[Math.floor(Math.random() * EGG_COLORS.length)]).convertSRGBToLinear(),
        roughness: 0.5,
        transparent: true,
      });
      const mesh = new THREE.Mesh(geometry, material);
      const angle = Math.random() * Math.PI * 2;
      const spread = Math.sqrt(Math.random()) * 45;
      mesh.position.set(Math.cos(angle) * spread, 260, Math.sin(angle) * spread);
      mesh.quaternion.setFromEuler(new THREE.Euler(Math.random() * 6, 0, Math.random() * 6));
      scene.add(mesh);
      eggs.push({ mesh, velocity: new THREE.Vector3(0, -120, 0), age: 0 });
    },
    update: (seconds: number) => {
      if (!eggs.length) return;
      const elapsed = Math.min(seconds, 0.1);
      const steps = Math.ceil(elapsed / 0.008);
      for (let step = 0; step < steps; step++) {
        eggs.forEach((egg) => move(egg, elapsed / steps));
        separate();
      }
      for (let i = eggs.length - 1; i >= 0; i--) {
        const egg = eggs[i];
        egg.age += seconds;
        egg.mesh.material.opacity = Math.min(1, 1 - (egg.age - EGG_STAY_SECONDS) / EGG_FADE_SECONDS);
        if (egg.age >= EGG_STAY_SECONDS + EGG_FADE_SECONDS || egg.mesh.position.y < -1500) remove(i);
      }
    },
    dispose: () => {
      while (eggs.length) remove(0);
      geometry.dispose();
    },
  };
}

function createViewer(holder: HTMLElement, capData: ArrayBuffer, baseData: ArrayBuffer): Viewer {
  const THREE = (window as any).THREE;
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  const canvas: HTMLCanvasElement = renderer.domElement;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputEncoding = THREE.sRGBEncoding;
  canvas.tabIndex = 0;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "3D skull model. Use the arrow keys to turn it and plus or minus to zoom.");
  holder.appendChild(canvas);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(32, 1, 1, 3000);
  const controls = new THREE.OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.minDistance = 120;
  controls.maxDistance = 1400;
  controls.autoRotateSpeed = 1.6;

  scene.add(new THREE.HemisphereLight(0xfff4e4, 0x3a1418, 0.3));
  const keyLight = new THREE.DirectionalLight(0xfff6e8, 0.62);
  keyLight.position.set(-1.1, 1.1, 0.35);
  const rimLight = new THREE.DirectionalLight(0xffb9a0, 0.16);
  rimLight.position.set(1, 0.2, -0.6);
  camera.add(keyLight, rimLight);
  scene.add(camera);

  const material = new THREE.MeshStandardMaterial({
    color: new THREE.Color(0xe2d2b0).convertSRGBToLinear(),
    roughness: 0.66,
    metalness: 0,
    vertexColors: true,
  });
  const cap = new THREE.Mesh(buildGeometry(THREE, capData), material);
  const base = new THREE.Mesh(buildGeometry(THREE, baseData), material);
  scene.add(cap, base);

  const brainMaterial = material.clone();
  brainMaterial.color = new THREE.Color(0xd3b1ae).convertSRGBToLinear();
  let brain: any = null;
  let disposed = false;

  let part: Part = "both";
  let liftAmount = START_LIFT;

  let brainGap = 0;
  let brainOnly = false;

  // The brain reaches well past a single part, so those views need more room.
  const withBrain = () => (part === "cap" || part === "base") && Boolean(brain?.visible);
  const middle = () => {
    if (part === "both") return liftAmount * 0.45;
    if (part === "brain") return 2;
    if (part === "cap") return withBrain() ? 8 - brainGap * 0.45 : 26;
    return withBrain() ? -5 + brainGap * 0.45 : -49;
  };
  const viewDistance = () => VIEWS[part].distance + (withBrain() ? (part === "base" ? 130 : 70) : 0);
  const applyLift = () => {
    cap.position.y = part === "both" ? liftAmount * 0.9 : 0;
    controls.target.y = middle();
    if (!brain) return;
    // With both parts showing, this looks centered in the gap between them.
    if (part === "both") brain.position.y = liftAmount * 0.31;
    else brain.position.y = brainGap * (part === "base" ? 0.9 : part === "cap" ? -0.9 : 0);
  };
  const reset = () => {
    const aspect = canvas.clientWidth / Math.max(canvas.clientHeight, 1);
    const { elevation, turn } = VIEWS[part];
    const distance = viewDistance() * Math.max(1, 1.05 / aspect);
    controls.target.set(0, middle(), 0);
    camera.position.set(
      distance * Math.cos(elevation) * Math.sin(turn),
      middle() + distance * Math.sin(elevation),
      distance * Math.cos(elevation) * Math.cos(turn)
    );
    controls.update();
  };
  const setPart = (next: Part) => {
    part = next;
    cap.visible = part === "both" || part === "cap";
    base.visible = part === "both" || part === "base";
    applyLift();
  };
  // Make a change without losing the angle or zoom the visitor chose.
  const keepAngle = (change: () => void) => {
    const offset = camera.position.clone().sub(controls.target);
    const oldDistance = viewDistance();
    change();
    camera.position.copy(controls.target).addScaledVector(offset, viewDistance() / oldDistance);
  };
  const show = (next: Part) => {
    brainOnly = next === "brain";
    if (!brainOnly) {
      setPart(next);
      reset();
    } else if (brain?.visible) {
      keepAngle(() => setPart("brain"));
    }
    // Otherwise the skull stays until the brain has loaded, so the view is never empty.
  };

  canvas.addEventListener("keydown", (event) => {
    const view = new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
    if (event.key === "ArrowLeft") view.theta -= 0.12;
    else if (event.key === "ArrowRight") view.theta += 0.12;
    else if (event.key === "ArrowUp") view.phi -= 0.12;
    else if (event.key === "ArrowDown") view.phi += 0.12;
    else if (event.key === "+" || event.key === "=") view.radius *= 0.9;
    else if (event.key === "-") view.radius *= 1.1;
    else return;
    event.preventDefault();
    view.makeSafe();
    view.radius = Math.min(controls.maxDistance, Math.max(controls.minDistance, view.radius));
    camera.position.setFromSpherical(view).add(controls.target);
  });

  // Easter egg: the space bar, or a double tap on a touch screen, drops an egg.
  const eggs = createEggs(THREE, scene);
  eggs.landOn(cap);
  eggs.landOn(base);
  let tabbing = false;
  const onPointer = () => { tabbing = false; };
  const onSpace = (event: KeyboardEvent) => {
    if (event.key === "Tab") tabbing = true;
    if (event.code !== "Space" || event.ctrlKey || event.metaKey || event.altKey) return;
    if (tabbing && event.target instanceof HTMLButtonElement) return;
    event.preventDefault();
    if (event.type === "keydown" && !event.repeat) eggs.drop();
  };
  window.addEventListener("keydown", onSpace);
  window.addEventListener("keyup", onSpace);
  window.addEventListener("pointerdown", onPointer, true);

  let taps = 0;
  let lastTap = 0;
  let press: { id: number; x: number; y: number; time: number } | null = null;
  canvas.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "touch") return;
    // A second finger means a pinch, not a tap.
    if (!event.isPrimary) { press = null; taps = 0; return; }
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, time: event.timeStamp };
  });
  canvas.addEventListener("pointerup", (event) => {
    if (!press || event.pointerId !== press.id) return;
    const moved = Math.hypot(event.clientX - press.x, event.clientY - press.y);
    const isTap = moved < 14 && event.timeStamp - press.time < 300;
    press = null;
    if (!isTap) { taps = 0; return; }
    taps = event.timeStamp - lastTap < 450 ? taps + 1 : 1;
    lastTap = event.timeStamp;
    if (taps === 2) { taps = 0; eggs.drop(); }
  });
  canvas.addEventListener("pointercancel", () => { press = null; taps = 0; });

  let sized = false;
  const resize = () => {
    const width = holder.clientWidth;
    const height = holder.clientHeight;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    if (!sized) {
      sized = true;
      show(part);
    }
  };
  const observer = new ResizeObserver(resize);
  observer.observe(holder);
  resize();

  let lastFrame = 0;
  renderer.setAnimationLoop((time: number) => {
    eggs.update(lastFrame ? (time - lastFrame) / 1000 : 0);
    lastFrame = time;
    controls.update();
    renderer.render(scene, camera);
  });

  return {
    show,
    shownPart: () => part,
    lift: (amount) => { liftAmount = amount; applyLift(); },
    separateBrain: (amount) => { brainGap = amount; applyLift(); },
    spin: (on) => { controls.autoRotate = on; },
    showBrain: async (on) => {
      if (on && !brain) {
        const data = await loadModel("brain").catch((error) => {
          brainOnly = false;
          throw error;
        });
        if (disposed) return;
        brain = new THREE.Mesh(buildGeometry(THREE, data), brainMaterial);
        brain.visible = false;
        scene.add(brain);
        eggs.landOn(brain);
      }
      if (!brain || brain.visible === on) return;
      keepAngle(() => {
        brain.visible = on;
        setPart(on && brainOnly ? "brain" : part);
      });
    },
    reset,
    dispose: () => {
      disposed = true;
      renderer.setAnimationLoop(null);
      observer.disconnect();
      window.removeEventListener("keydown", onSpace);
      window.removeEventListener("keyup", onSpace);
      window.removeEventListener("pointerdown", onPointer, true);
      eggs.dispose();
      controls.dispose();
      cap.geometry.dispose();
      base.geometry.dispose();
      brain?.geometry.dispose();
      material.dispose();
      brainMaterial.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}

export default function TrentsSkull() {
  const holderRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<Viewer | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [part, setPart] = useState<Part>("both");
  const [lift, setLift] = useState(START_LIFT);
  const [brainGap, setBrainGap] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [brain, setBrain] = useState<"hidden" | "loading" | "shown" | "failed">("hidden");
  const [infoOpen, setInfoOpen] = useState(false);

  useEffect(() => {
    const abort = new AbortController();

    Promise.all([loadModel("cap", abort.signal), loadModel("base", abort.signal), loadLibraries()])
      .then(([capData, baseData]) => {
        if (abort.signal.aborted || !holderRef.current) return;
        viewerRef.current = createViewer(holderRef.current, capData, baseData);
        setStatus("ready");
      })
      .catch((error) => {
        if (abort.signal.aborted) return;
        console.error(error);
        setStatus("failed");
      });

    return () => {
      abort.abort();
      viewerRef.current?.dispose();
      viewerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!infoOpen) return;
    const onEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setInfoOpen(false); };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [infoOpen]);

  const showPart = (id: Part) => {
    setPart(id);
    viewerRef.current?.show(id);
  };

  const showBrain = async () => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    setBrain("loading");
    try {
      await viewer.showBrain(true);
      setBrain("shown");
    } catch (error) {
      console.error(error);
      setBrain("failed");
      setPart(viewer.shownPart());
    }
  };

  const openSkull = () => {
    if (lift !== 0) return;
    setLift(BRAIN_LIFT);
    viewerRef.current?.lift(BRAIN_LIFT);
  };

  const togglePart = (id: "cap" | "base") => {
    if (part === id) {
      showPart("brain");
      if (brain === "hidden" || brain === "failed") showBrain();
    } else if (part === "both") {
      showPart(id === "cap" ? "base" : "cap");
    } else if (part === "brain") {
      showPart(id);
    } else {
      if (brain === "shown" || brain === "loading") openSkull();
      showPart("both");
    }
  };

  const toggleBrain = () => {
    if (brain === "shown") {
      // Never leave the view empty.
      if (part === "brain") showPart("both");
      viewerRef.current?.showBrain(false);
      setBrain("hidden");
      return;
    }
    if (part === "both") openSkull();
    showBrain();
  };

  const ready = status === "ready";

  return (
    <>
      <Head>
        <title>Trent&apos;s Big Head</title>
        <meta name="description" content="An interactive, life-size 3D model of Trent's skull." />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <div className={`${styles.page} ${literata.className}`}>
        <header className={styles.header}>
          <h1>Trent&apos;s Big Head</h1>
          <p>
            Life size: 149 × 189 × 151 mm. Drag to turn, scroll or pinch to zoom.
            <span className={styles.eggHint}>
              <span className={styles.keyboardOnly}>Space: egg</span>
              <span className={styles.touchOnly}>Double tap: egg</span>
            </span>
          </p>
        </header>
        <div ref={holderRef} className={styles.viewer}>
          {!ready && (
            <div className={styles.message} role="status">
              {status === "loading"
                ? "Loading the model…"
                : "The 3D model could not be shown. Reload the page, or try another browser."}
            </div>
          )}
          <button
            type="button"
            className={styles.infoButton}
            aria-label="About this model"
            aria-expanded={infoOpen}
            aria-controls="info"
            onClick={() => setInfoOpen(!infoOpen)}
          >
            i
          </button>
          <div id="info" className={styles.info} hidden={!infoOpen}>
            <p>These are real CT scans of my skull and brain, taken on February 22, 2016, when I was 25 years old.</p>
            <p>
              Life size (width × length × height):
              <br />
              Skull: 149 × 189 × 151 mm
              <br />
              Brain: 135 × 164 × 124 mm
            </p>
          </div>
        </div>
        <div className={styles.controls}>
          <div className={styles.buttons} role="group" aria-label="Parts shown">
            {PARTS.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                disabled={!ready}
                aria-pressed={part === "both" || part === id}
                onClick={() => togglePart(id)}
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              disabled={!ready || brain === "loading"}
              aria-pressed={brain === "shown"}
              onClick={toggleBrain}
            >
              {brain === "failed" ? "Retry brain" : "Brain"}
            </button>
          </div>
          <label className={styles.lift}>
            {SLIDER_LABELS[part]}
            <input
              type="range"
              min="0"
              max="100"
              value={part === "both" ? lift : brainGap}
              disabled={!ready || part === "brain" || (part !== "both" && brain !== "shown")}
              onChange={(event) => {
                const amount = Number(event.target.value);
                if (part === "both") {
                  setLift(amount);
                  viewerRef.current?.lift(amount);
                } else {
                  setBrainGap(amount);
                  viewerRef.current?.separateBrain(amount);
                }
              }}
            />
          </label>
          <div className={styles.buttons}>
            <button
              type="button"
              disabled={!ready}
              aria-pressed={spinning}
              onClick={() => { setSpinning(!spinning); viewerRef.current?.spin(!spinning); }}
            >
              Spin
            </button>
            <button type="button" disabled={!ready} onClick={() => viewerRef.current?.reset()}>
              Reset view
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

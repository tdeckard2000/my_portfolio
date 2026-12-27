import Head from "next/head";
import React, { useEffect, useRef, useState } from "react";
import { Literata } from "@next/font/google";
import styles from "@/styles/TrentsSkull.module.css";

const literata = Literata({ subsets: ["latin"], weight: ["400", "600"] });

type Part = "both" | "cap" | "base";
type Viewer = {
  show: (part: Part) => void;
  lift: (amount: number) => void;
  spin: (on: boolean) => void;
  reset: () => void;
  dispose: () => void;
};

const START_LIFT = 35;
const PARTS: { id: Part; label: string }[] = [
  { id: "both", label: "Both parts" },
  { id: "cap", label: "Cap" },
  { id: "base", label: "Base" },
];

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

async function loadModel(name: "cap" | "base", signal: AbortSignal) {
  const response = await fetch(`/models/trents-skull/${name}.bin`, { signal });
  if (!response.ok) throw new Error(`Could not load ${name}: ${response.status}`);
  return response.arrayBuffer();
}

/*
  Model file layout: vertex count and triangle count (uint32 each), positions (3 x int16
  per vertex, 0.005 mm steps, z up), one shade byte per vertex, then 3-byte triangle corners.
*/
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

  let part: Part = "both";
  let liftAmount = START_LIFT;

  const middle = () => (part === "cap" ? 26 : part === "base" ? -49 : liftAmount * 0.45);
  const applyLift = () => {
    cap.position.y = part === "both" ? liftAmount * 0.9 : 0;
    controls.target.y = middle();
  };
  const reset = () => {
    const aspect = canvas.clientWidth / Math.max(canvas.clientHeight, 1);
    const distance = (part === "both" ? 470 : 380) * Math.max(1, 1.05 / aspect);
    const elevation = part === "base" ? 0.85 : part === "cap" ? -0.45 : 0.2;
    const turn = -0.62;
    controls.target.set(0, middle(), 0);
    camera.position.set(
      distance * Math.cos(elevation) * Math.sin(turn),
      middle() + distance * Math.sin(elevation),
      distance * Math.cos(elevation) * Math.cos(turn)
    );
    controls.update();
  };
  const show = (next: Part) => {
    part = next;
    cap.visible = part !== "base";
    base.visible = part !== "cap";
    applyLift();
    reset();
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

  renderer.setAnimationLoop(() => {
    controls.update();
    renderer.render(scene, camera);
  });

  return {
    show,
    lift: (amount) => { liftAmount = amount; applyLift(); },
    spin: (on) => { controls.autoRotate = on; },
    reset,
    dispose: () => {
      renderer.setAnimationLoop(null);
      observer.disconnect();
      controls.dispose();
      cap.geometry.dispose();
      base.geometry.dispose();
      material.dispose();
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
  const [spinning, setSpinning] = useState(false);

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
          <p>Life size: 149 × 189 × 151 mm. Drag to turn, scroll or pinch to zoom.</p>
        </header>
        <div ref={holderRef} className={styles.viewer}>
          {!ready && (
            <div className={styles.message} role="status">
              {status === "loading"
                ? "Loading the model…"
                : "The 3D model could not be shown. Reload the page, or try another browser."}
            </div>
          )}
        </div>
        <div className={styles.controls}>
          <div className={styles.buttons} role="group" aria-label="Parts shown">
            {PARTS.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                disabled={!ready}
                aria-pressed={part === id}
                onClick={() => { setPart(id); viewerRef.current?.show(id); }}
              >
                {label}
              </button>
            ))}
          </div>
          <label className={styles.lift}>
            Lift cap
            <input
              type="range"
              min="0"
              max="100"
              value={lift}
              disabled={!ready || part !== "both"}
              onChange={(event) => {
                const amount = Number(event.target.value);
                setLift(amount);
                viewerRef.current?.lift(amount);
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

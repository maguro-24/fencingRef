import { useEffect, useRef, useState } from "react";
import { DrawingUtils, FilesetResolver, PoseLandmarker } from "@mediapipe/tasks-vision";

// keep this version the same as the one in package.json
const WASM = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.5.0/wasm";
const MODEL =
  "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task";

type Pose = { x: number; y: number }[];

// shoulder-to-hip length: bigger means closer to the camera, and it changes little in a lunge
const torso = (p: Pose) =>
  Math.hypot((p[11].x + p[12].x - p[23].x - p[24].x) / 2, (p[11].y + p[12].y - p[23].y - p[24].y) / 2);

export default function VideoTest() {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [landmarker, setLandmarker] = useState<PoseLandmarker | null>(null);
  const [src, setSrc] = useState("");
  const [status, setStatus] = useState("Loading pose model");

  useEffect(() => {
    let cancelled = false;
    let created: PoseLandmarker | undefined;
    (async () => {
      try {
        const files = await FilesetResolver.forVisionTasks(WASM);
        created = await PoseLandmarker.createFromOptions(files, {
          baseOptions: { modelAssetPath: MODEL },
          runningMode: "VIDEO",
          numPoses: 6,
        });
        if (cancelled) return created.close();
        setLandmarker(created);
        setStatus("Choose a video");
      } catch (e) {
        setStatus(`Model failed to load: ${e}`);
      }
    })();
    return () => {
      cancelled = true;
      created?.close();
    };
  }, []);

  useEffect(() => {
    const v = video.current;
    const c = canvas.current;
    const ctx = c?.getContext("2d");
    if (!landmarker || !src || !v || !c || !ctx) return;
    const draw = new DrawingUtils(ctx);
    let frame = 0;
    let lastTime = -1;

    const tick = () => {
      if (v.readyState >= 2 && v.currentTime !== lastTime) {
        lastTime = v.currentTime;
        if (c.width !== v.videoWidth) c.width = v.videoWidth;
        if (c.height !== v.videoHeight) c.height = v.videoHeight;
        const { landmarks } = landmarker.detectForVideo(v, performance.now());
        ctx.clearRect(0, 0, c.width, c.height);
        const fencers = [...landmarks].sort((a, b) => torso(b) - torso(a)).slice(0, 2);
        for (const pose of fencers) {
          draw.drawConnectors(pose, PoseLandmarker.POSE_CONNECTIONS);
          draw.drawLandmarks(pose, { radius: 3 });
        }
        setStatus(`People found: ${landmarks.length}, showing ${fencers.length}`);
      }
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [landmarker, src]);

  return (
    <div style={{ padding: 12 }}>
      <input
        type="file"
        accept="video/*"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          if (src) URL.revokeObjectURL(src);
          setSrc(URL.createObjectURL(file));
        }}
      />
      <p>{status}</p>
      <div style={{ position: "relative" }}>
        <video ref={video} src={src || undefined} controls muted playsInline style={{ width: "100%", display: "block" }} />
        <canvas ref={canvas} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none" }} />
      </div>
    </div>
  );
}
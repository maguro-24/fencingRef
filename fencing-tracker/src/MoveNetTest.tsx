import { useEffect, useRef, useState } from "react";
import * as tf from "@tensorflow/tfjs";
import * as poseDetection from "@tensorflow-models/pose-detection";
import { center, distance, follow, type Track } from "./tracking";

const COLORS = ["#ff2d55", "#39ff14"]; // left, right
const MIN_SCORE = 0.2;
const BONES = poseDetection.util.getAdjacentPairs(poseDetection.SupportedModels.MoveNet);

export default function MoveNetTest() {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [detector, setDetector] = useState<poseDetection.PoseDetector | null>(null);
  const [src, setSrc] = useState("");
  const [status, setStatus] = useState("Loading pose model");
  const [picked, setPicked] = useState(0);
  const tracks = useRef<Track[]>([]);
  const latest = useRef<{ frame: HTMLCanvasElement; poses: poseDetection.Pose[] } | null>(null);

  // draws the last analyzed frame, with the matched skeletons on top
  const draw = (matches: number[]) => {
    const c = canvas.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx || !latest.current) return;
    const { frame, poses } = latest.current;
    if (c.width !== frame.width) c.width = frame.width;
    if (c.height !== frame.height) c.height = frame.height;
    ctx.drawImage(frame, 0, 0);
    ctx.lineWidth = Math.max(3, c.width / 400);
    matches.forEach((index, side) => {
      if (index < 0) return;
      const { keypoints } = poses[index];
      ctx.strokeStyle = ctx.fillStyle = COLORS[side];
      for (const [i, j] of BONES) {
        const a = keypoints[i];
        const b = keypoints[j];
        if ((a.score ?? 0) < MIN_SCORE || (b.score ?? 0) < MIN_SCORE) continue;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
      for (const k of keypoints) {
        if ((k.score ?? 0) < MIN_SCORE) continue;
        ctx.beginPath();
        ctx.arc(k.x, k.y, ctx.lineWidth, 0, 2 * Math.PI);
        ctx.fill();
      }
    });
  };

  const reset = () => {
    tracks.current = [];
    setPicked(0);
    draw([]);
  };

  const pick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const c = e.currentTarget;
    if (!latest.current || tracks.current.length >= 2) return;
    const box = c.getBoundingClientRect();
    const tap = {
      x: ((e.clientX - box.left) / box.width) * c.width,
      y: ((e.clientY - box.top) / box.height) * c.height,
    };
    const centers = latest.current.poses.map((p) => center(p.keypoints));
    let best = -1;
    centers.forEach((p, i) => {
      if (p && distance(p, tap) < c.width * 0.15 && (best < 0 || distance(p, tap) < distance(centers[best]!, tap)))
        best = i;
    });
    if (best < 0) return;
    tracks.current.push({ at: centers[best]!, missed: 0 });
    setPicked(tracks.current.length);
    draw(tracks.current.map((t) => centers.findIndex((p) => p && distance(p, t.at) < 1)));
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await tf.ready();
        const d = await poseDetection.createDetector(poseDetection.SupportedModels.MoveNet, {
          modelType: poseDetection.movenet.modelType.MULTIPOSE_LIGHTNING,
          multiPoseMaxDimension: 512, // default 256; try 768 if it still misses
          minPoseScore: 0.15,
        });
        if (cancelled) return d.dispose();
        setDetector(d);
        setStatus("Choose a video");
      } catch (e) {
        setStatus(`Model failed to load: ${e}`);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const v = video.current;
    const c = canvas.current;
    const ctx = c?.getContext("2d");
    if (!detector || !src || !v || !c || !ctx) return;
    let stopped = false;
    let lastTime = -1;
    const snapshot = document.createElement("canvas"); // the frame being analyzed

    const tick = async () => {
      if (v.readyState >= 2 && v.currentTime !== lastTime) {
        lastTime = v.currentTime;
        snapshot.width = v.videoWidth;
        snapshot.height = v.videoHeight;
        snapshot.getContext("2d")!.drawImage(v, 0, 0);
        const poses = await detector.estimatePoses(snapshot);
        if (stopped) return;
        latest.current = { frame: snapshot, poses };
        const centers = poses.map((p) => center(p.keypoints));
        const matches = follow(tracks.current, centers, v.videoWidth * 0.08);
        draw(matches);
        setStatus(`Fencers found: ${matches.filter((i) => i >= 0).length} of ${tracks.current.length}`);
      }
      if (!stopped) requestAnimationFrame(tick);
    };
    tick();
    return () => {
      stopped = true;
    };
  }, [detector, src]);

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
          latest.current = null;
          reset();
        }}
      />
      <p>
        {picked === 0 ? "Pause, then tap the left fencer" : picked === 1 ? "Now tap the right fencer" : status}{" "}
        {picked > 0 && <button onClick={reset}>Pick again</button>}
      </p>
      <video ref={video} src={src || undefined} controls muted playsInline style={{ width: "100%", maxWidth: 320, display: "block" }} />
      <canvas ref={canvas} onClick={pick} style={{ width: "100%", display: "block" }} />
    </div>
  );
}
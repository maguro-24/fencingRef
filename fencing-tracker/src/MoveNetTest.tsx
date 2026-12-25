import { useEffect, useRef, useState } from "react";
import * as tf from "@tensorflow/tfjs";
import * as poseDetection from "@tensorflow-models/pose-detection";
import { center, distance, follow, type Track } from "./tracking";
import { elbowAngle, type Hand } from "./arm";
import { backgroundShift } from "./pan";
import { playable } from "./mov";
import {
  getMovementSnapshot,
  newMovementTracker,
  recordMovement,
  type MovementSnapshot,
} from "./movement";
import {
  getRightOfWaySnapshot,
  newRightOfWayTracker,
  recordRightOfWay,
  resolveRightOfWay,
  type RightOfWaySnapshot,
} from "./rightOfWay";

const COLORS = ["#ff2d55", "#39ff14"]; // left, right
const MIN_SCORE = 0.2;
const BONES = poseDetection.util.getAdjacentPairs(poseDetection.SupportedModels.MoveNet);

const emptyMovement = (): MovementSnapshot => ({
  left: { displacement: null, velocity: null },
  right: { displacement: null, velocity: null },
  distanceChange: null,
});

const signed = (value: number | null) =>
  value === null ? "not enough data" : `${value >= 0 ? "+" : ""}${value.toFixed(2)}`;

const movementLabel = (value: number | null) => {
  if (value === null) return "unknown";
  if (value > 0.04) return "advancing";
  if (value < -0.04) return "retreating";
  return "approximately stationary";
};

interface ExchangeLog {
  lights: string[];
  scoreCount: number;
  time: number;
  movement: MovementSnapshot;
  rightOfWay: string;
  rightOfWayReason: string;
}

interface Props {
  onScore?: (side: "left" | "right") => void;
  onRemoveScore?: () => void;
}

export default function MoveNetTest({ onScore, onRemoveScore }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [marks, setMarks] = useState<{ start: number | null; end: number | null }>({ start: null, end: null });
  const [mode, setMode] = useState<"mark" | "track">("mark");
  const stopAt = useRef<number | null>(null); // pause tracking here
  const [converting, setConverting] = useState("");
  const redo = useRef(false); // analyze the frame again after a seek
  const [detector, setDetector] = useState<poseDetection.PoseDetector | null>(null);
  const [src, setSrc] = useState("");
  const [status, setStatus] = useState("Loading pose model");
  const [picked, setPicked] = useState(0);
  const tracks = useRef<Track[]>([]);
  const movement = useRef(newMovementTracker());
  const [movementNow, setMovementNow] = useState<MovementSnapshot>(emptyMovement());
  const rightOfWay = useRef(newRightOfWayTracker());
  const [rightOfWayNow, setRightOfWayNow] = useState<RightOfWaySnapshot>(
    getRightOfWaySnapshot(rightOfWay.current),
  );
  const [log, setLog] = useState<ExchangeLog[]>([]);
  const [activeLights, setActiveLights] = useState<string[]>([]);
  const hands = useRef<Hand[]>(["right", "right"]);
  const [angles, setAngles] = useState<(number | null)[]>([null, null]);

  const resetMovement = () => {
    movement.current = newMovementTracker();
    setMovementNow(emptyMovement());
    rightOfWay.current = newRightOfWayTracker();
    setRightOfWayNow(getRightOfWaySnapshot(rightOfWay.current));
  };

  const endExchange = () => {
    const time = video.current?.currentTime ?? 0;
    const reading = getMovementSnapshot(movement.current, time);
    const lights = [...activeLights];
    const scoreCount = lights.filter((light) => light === "Left red" || light === "Right green").length;
    const row = resolveRightOfWay(rightOfWay.current, "Exchange recorded");
    setRightOfWayNow(row);
    const rightOfWaySide = row.prediction === "left" ? "Left fencer" : row.prediction === "right" ? "Right fencer" : "Not assigned";
    setLog((old) => [...old, {
      lights,
      scoreCount,
      time,
      movement: reading,
      rightOfWay: rightOfWaySide,
      rightOfWayReason: row.reason,
    }]);
    movement.current = newMovementTracker();
    setMovementNow(emptyMovement());
    if (lights.includes("Left red")) onScore?.("left");
    if (lights.includes("Right green")) onScore?.("right");
    setActiveLights([]);
  };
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
    resetMovement();
    setPicked(0);
    draw([]);
  };

  const trackExchange = () => {
    const v = video.current;
    if (!v || marks.start === null) return;
    v.pause();
    v.muted = true;
    v.playbackRate = 0.25;
    stopAt.current = null;
    setMode("track");
    setActiveLights([]);
    v.currentTime = marks.start; // onSeeked clears the old tracking
  };

  const playExchange = () => {
    const v = video.current;
    if (!v) return;
    stopAt.current = marks.end;
    v.play().catch(() => {});
  };

  const backToMarking = () => {
    const v = video.current;
    if (!v) return;
    v.pause();
    v.muted = false;
    v.playbackRate = 1;
    stopAt.current = null;
    setMode("mark");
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
    const small = document.createElement("canvas"); // shrunk copy for measuring camera movement
    const smallCtx = small.getContext("2d", { willReadFrequently: true })!;
    let previous: Uint8Array | null = null;
    let previousTime = 0;
    let camera = 0; // how far the picture has slid since this video was loaded

    const tick = async () => {
      if (stopAt.current !== null && v.currentTime >= stopAt.current) {
        v.pause();
        stopAt.current = null;
      }
      if (v.readyState >= 2 && !v.seeking && (v.currentTime !== lastTime || redo.current)) {
        redo.current = false;
        lastTime = v.currentTime;
        snapshot.width = v.videoWidth;
        snapshot.height = v.videoHeight;
        snapshot.getContext("2d")!.drawImage(v, 0, 0);
        const poses = await detector.estimatePoses(snapshot);
        if (stopped) return;
        latest.current = { frame: snapshot, poses };
        const centers = poses.map((p) => center(p.keypoints));
        small.width = 320;
        small.height = Math.round((320 * snapshot.height) / snapshot.width);
        smallCtx.drawImage(snapshot, 0, 0, small.width, small.height);
        const rgba = smallCtx.getImageData(0, 0, small.width, small.height).data;
        const gray = new Uint8Array(small.width * small.height);
        for (let i = 0; i < gray.length; i++) gray[i] = (rgba[i * 4] + rgba[i * 4 + 1] + rgba[i * 4 + 2]) / 3;

        const scale = small.width / snapshot.width;
        const people = poses.flatMap(({ keypoints }) => {
          const seen = keypoints.filter((k) => (k.score ?? 0) >= MIN_SCORE);
          if (seen.length === 0) return [];
          const xs = seen.map((k) => k.x * scale);
          const ys = seen.map((k) => k.y * scale);
          return [{
            left: Math.min(...xs),
            right: Math.max(...xs),
            top: Math.min(...ys),
            bottom: Math.max(...ys),
          }];
        });
        // only compare neighboring frames, not two sides of a skip
        const neighbors = previous && Math.abs(lastTime - previousTime) < 0.5;
        const shift = neighbors ? backgroundShift(previous!, gray, small.width, small.height, people) / scale : 0;
        previous = gray;
        previousTime = lastTime;
        camera += shift;
        tracks.current.forEach((t) => (t.at = { ...t.at, x: t.at.x + shift }));

        const matches = follow(tracks.current, centers, v.videoWidth * 0.08);
        draw(matches);
        const elbows = [0, 1].map((side) => (matches[side] >= 0 ? elbowAngle(poses[matches[side]].keypoints, hands.current[side]) : null));
        setAngles(elbows);
        if (tracks.current.length === 2) {
          const positions: [
            { x: number; size: number } | null,
            { x: number; size: number } | null,
          ] = [
            matches[0] >= 0
              ? { x: tracks.current[0].at.x - camera, size: tracks.current[0].at.size }
              : null,
            matches[1] >= 0
              ? { x: tracks.current[1].at.x - camera, size: tracks.current[1].at.size }
              : null,
          ];
          recordMovement(movement.current, lastTime, positions);
          const reading = getMovementSnapshot(movement.current, lastTime);
          setMovementNow(reading);
          const row = recordRightOfWay(
            rightOfWay.current,
            lastTime,
            reading,
            elbows,
          );
          setRightOfWayNow(row);
        }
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
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          if (src) URL.revokeObjectURL(src);
          setSrc("");
          setConverting("Preparing video…");
          let clip: Blob = file;
          try {
            clip = await playable(file);
            setConverting("");
          } catch (error) {
            setConverting(`Couldn't convert this file, using the original: ${error}`);
          }
          setSrc(URL.createObjectURL(clip));
          latest.current = null;
          setLog([]);
          setMarks({ start: null, end: null });
          setMode("mark");
          stopAt.current = null;
          setActiveLights([]);
          reset();
        }}
      />
      {converting && <p>{converting}</p>}
      <p>
        {picked === 0 ? "Pause, then tap the left fencer" : picked === 1 ? "Now tap the right fencer" : status}{" "}
        {picked > 0 && <button onClick={reset}>Pick again</button>}
      </p>
      <video
        ref={video}
        onSeeked={() => {
          tracks.current = [];
          latest.current = null;
          redo.current = true;
          setPicked(0);
          resetMovement();
        }}
        src={src || undefined}
        controls
        playsInline
        style={{ width: "100%", maxWidth: 320, display: "block" }}
      />
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
        {mode === "mark" ? (
          <>
            <button disabled={!src} onClick={() => setMarks({ start: video.current!.currentTime, end: null })}>
              Mark allez
            </button>
            <button
              disabled={marks.start === null}
              onClick={() => {
                const time = video.current!.currentTime;
                if (time > marks.start!) setMarks({ ...marks, end: time });
              }}
            >
              Mark touch
            </button>
            <button disabled={marks.end === null} onClick={trackExchange}>
              Track this bout
            </button>
          </>
        ) : (
          <>
            <button disabled={picked < 2} onClick={playExchange}>Play bout</button>
            <button onClick={trackExchange}>Restart bout</button>
            <button onClick={backToMarking}>Mark another</button>
          </>
        )}
      </div>
      <div style={{ fontSize: 12, opacity: 0.75, marginTop: 4 }}>
        Allez: {marks.start === null ? "not marked" : `${marks.start.toFixed(2)}s`}, lights:{" "}
        {marks.end === null ? "not marked" : `${marks.end.toFixed(2)}s`}
      </div>
      <section style={{ margin: "12px 0", padding: 10, border: "1px solid #8886", borderRadius: 8 }}>
        <strong>Live movement (positive = advancing, negative = retreating)</strong>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 16, marginTop: 8 }}>
          <div>
            <strong style={{ color: COLORS[0] }}>Left fencer</strong>
            <div>2-second displacement: {signed(movementNow.left.displacement)} torso lengths</div>
            <div>Velocity: {signed(movementNow.left.velocity)} torso lengths/sec</div>
            <div>{movementLabel(movementNow.left.velocity)}</div>
          </div>
          <div>
            <strong style={{ color: COLORS[1] }}>Right fencer</strong>
            <div>2-second displacement: {signed(movementNow.right.displacement)} torso lengths</div>
            <div>Velocity: {signed(movementNow.right.velocity)} torso lengths/sec</div>
            <div>{movementLabel(movementNow.right.velocity)}</div>
          </div>
        </div>
        <div style={{ marginTop: 8 }}>
          Distance change over 2 seconds: {signed(movementNow.distanceChange)} torso lengths
          <div style={{ fontSize: 12, opacity: 0.75 }}>Negative means closing; positive means separating.</div>
        </div>
      </section>
      <section style={{ margin: "12px 0", padding: 10, border: "1px solid #8886", borderRadius: 8 }}>
        <strong>Right of way</strong>
        <div style={{ marginTop: 6, fontSize: 18, fontWeight: 700 }}>
          {rightOfWayNow.prediction === "left"
            ? "Left fencer has right of way"
            : rightOfWayNow.prediction === "right"
              ? "Right fencer has right of way"
              : "Right of way not assigned yet"}
        </div>
        <div style={{ marginTop: 6 }}>{rightOfWayNow.status}</div>
        <div style={{ fontSize: 12, opacity: 0.75, marginTop: 4 }}>
          <strong>Reasoning:</strong> {rightOfWayNow.reason}
        </div>
        <div style={{ fontSize: 12, opacity: 0.75, marginTop: 4 }}>
          Detects a bent-to-extended weapon arm while advancing. This is a video-based estimate,
          separate from the lights recorded below.
        </div>
      </section>
      <section style={{ margin: "12px 0", padding: 10, border: "1px solid #8886", borderRadius: 8 }}>
        <strong>Scoring-machine lights</strong>
        <div style={{ fontSize: 12, opacity: 0.75, margin: "4px 0 10px" }}>
          Select every light that was on. You can select multiple lights or none.
        </div>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
          {["Left red", "Left white", "Right green", "Right white"].map((light) => (
            <label key={light} style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <input
                type="checkbox"
                checked={activeLights.includes(light)}
                onChange={(e) => setActiveLights((old) => e.target.checked ? [...old, light] : old.filter((item) => item !== light))}
                disabled={picked < 2}
              />
              <span style={{ color: light.includes("red") ? "#ff2d55" : light.includes("green") ? "#39b54a" : "inherit" }}>{light}</span>
            </label>
          ))}
        </div>
        <div style={{ marginTop: 10 }}>
          <button onClick={endExchange} disabled={picked < 2} style={{ marginRight: 8, padding: "8px 16px" }}>
            Record lights
          </button>
          {log.length > 0 && <button onClick={() => {
            const last = log[log.length - 1];
            for (let i = 0; i < last.scoreCount; i++) onRemoveScore?.();
            setLog((old) => old.slice(0, -1));
          }}>Remove last</button>}
        </div>
      </section>
      <ol>
        {log.map((x, i) => (
          <li key={i}>
            Lights: {x.lights.length ? x.lights.join(" + ") : "None"} at {x.time.toFixed(2)}s:
            <div>Left: displacement {signed(x.movement.left.displacement)}, velocity {signed(x.movement.left.velocity)} torso lengths/sec ({movementLabel(x.movement.left.velocity)})</div>
            <div>Right: displacement {signed(x.movement.right.displacement)}, velocity {signed(x.movement.right.velocity)} torso lengths/sec ({movementLabel(x.movement.right.velocity)})</div>
            <div>Distance change: {signed(x.movement.distanceChange)} torso lengths</div>
            <div>Right of way: {x.rightOfWay}</div>
            <div>Reasoning: {x.rightOfWayReason}</div>
          </li>
        ))}
      </ol>
      <p>
        {["Left", "Right"].map((name, side) => (
          <span key={name} style={{ color: COLORS[side], marginRight: 16 }}>
            {name} arm: {angles[side] === null ? "not seen" : `${Math.round(angles[side]!)}°`}{" "}
            <select defaultValue="right" onChange={(e) => (hands.current[side] = e.target.value as Hand)}>
              <option value="right">right-handed</option>
              <option value="left">left-handed</option>
            </select>
          </span>
        ))}
      </p>
      <canvas ref={canvas} onClick={pick} style={{ width: "100%", display: "block" }} />
    </div>
  );
}
import { useEffect, useRef, useState } from "react";
import * as tf from "@tensorflow/tfjs";
import * as poseDetection from "@tensorflow-models/pose-detection";
import { center, distance, follow, type Track } from "./tracking";
import { elbowAngle, type Hand } from "./arm";
import { backgroundShift } from "./pan";
import { playable } from "./mov";
import "./movenet.css";
import { awardTouch } from "./touch";
import { estimateBlade } from "./blade";
import { findClicks, readAudio } from "./clicks";
import { afterContacts, autoCall, CALLS, carryOver, judge, snap, type ArmSample, type Call } from "./contact";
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
  touch: string;
  touchReason: string;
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
  const [audio, setAudio] = useState<Awaited<ReturnType<typeof readAudio>> | null>(null);
  const [audioError, setAudioError] = useState("");
  const clicks =
    audio && marks.start !== null && marks.end !== null
      ? findClicks(audio.samples, audio.sampleRate, marks.start, marks.end)
      : null;
  const arms = useRef<[ArmSample[], ArmSample[]]>([[], []]);
  const [reviewing, setReviewing] = useState(false);
  const replaying = useRef(false); // replays must not clear or add to the tracking
  const [calls, setCalls] = useState<Record<number, Call>>({});
  const [editing, setEditing] = useState<number | null>(null); // click whose choices are open
  const [dragging, setDragging] = useState(false);
  const [fileName, setFileName] = useState("");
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
    arms.current = [[], []];
    setCalls({});
    setEditing(null);
    movement.current = newMovementTracker();
    setMovementNow(emptyMovement());
    rightOfWay.current = newRightOfWayTracker();
    setRightOfWayNow(getRightOfWaySnapshot(rightOfWay.current));
  };

  const endExchange = () => {
    const time = marks.end ?? video.current?.currentTime ?? 0; // replays move the video
    const reading = getMovementSnapshot(movement.current, time);
    const lights = [...activeLights];
    const tracked = resolveRightOfWay(rightOfWay.current, "Exchange recorded");
    setRightOfWayNow(tracked);
    const contact = afterContacts(effective);
    const row = contact ? { prediction: contact.side, reason: contact.reason } : tracked;
    const touch = awardTouch(lights, row.prediction);
    const scoreCount = touch.side ? 1 : 0;
    if (log[0]?.scoreCount) onRemoveScore?.(); // recording again replaces the touch
    setLog([{
      lights,
      scoreCount,
      time,
      movement: reading,
      touch: touch.side === "left" ? "Left fencer" : touch.side === "right" ? "Right fencer" : "No touch awarded",
      // the right-of-way reasoning only matters when both fencers hit
      touchReason: touch.why.startsWith("Both") ? `${touch.why} ${row.reason}` : touch.why,
    }]);
    movement.current = newMovementTracker();
    setMovementNow(emptyMovement());
    if (touch.side) onScore?.(touch.side);
    setActiveLights([]);
  };
  // automatic calls, replaced by any answer from the person
  const effective: Record<number, Call> = {};
  let unanswered = 0;
  const carried = new Set<number>();
  let previous: { time: number; call: Call } | null = null;
  for (const time of clicks ?? []) {
    if ((arms.current[0][arms.current[0].length - 1]?.time ?? 0) < time + 0.12) continue; // not tracked yet
    let call: Call | null = calls[time] ?? autoCall(arms.current, time);
    if (!call) {
      call = carryOver(arms.current, time, previous);
      if (call) carried.add(time);
    }
    if (call) effective[time] = call;
    else unanswered += 1;
    previous = call ? { time, call } : null;
  }
  const contact = afterContacts(effective);
  const shown = contact
    ? { prediction: contact.side, status: "Updated from a blade contact", reason: contact.reason }
    : rightOfWayNow;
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
      const blade = estimateBlade(keypoints, hands.current[side], tracks.current[side]?.at.size ?? 0);
      if (blade) {
        ctx.setLineDash([ctx.lineWidth * 3, ctx.lineWidth * 2]); // dashed: estimated, not seen
        ctx.beginPath();
        ctx.moveTo(blade.from.x, blade.from.y);
        ctx.lineTo(blade.to.x, blade.to.y);
        ctx.stroke();
        ctx.setLineDash([]);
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
    setLog([]);
    replaying.current = false;
    setReviewing(false);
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
    setLog([]);
    replaying.current = false;
    setReviewing(false);
    const v = video.current;
    if (!v) return;
    v.pause();
    v.muted = false;
    v.playbackRate = 1;
    stopAt.current = null;
    setMode("mark");
  };

  // plays half a second either side of a click, at normal speed
  const listen = (time: number, rate = 1) => {
    const v = video.current;
    if (!v) return;
    if (mode === "track") {
      replaying.current = true;
      setReviewing(true);
    }
    v.muted = false;
    v.playbackRate = rate;
    v.currentTime = Math.max(0, time - 0.5);
    stopAt.current = time + 0.5;
    v.play().catch(() => {});
  };

  const load = async (file: File) => {
    // some systems give .mov files no type, so check the name too
    if (!file.type.startsWith("video/") && !/\.(mov|mp4|webm)$/i.test(file.name)) {
      setConverting("That file isn't a video.");
      return;
    }
    setFileName(file.name);
    if (src) URL.revokeObjectURL(src);
    setSrc("");
    replaying.current = false;
    setReviewing(false);
    setConverting("Preparing video…");
    let clip: Blob = file;
    try {
      clip = await playable(file);
      setConverting("");
    } catch (error) {
      setConverting(`Couldn't convert this file, using the original: ${error}`);
    }
    setSrc(URL.createObjectURL(clip));
    setAudio(null);
    setAudioError("");
    readAudio(clip).then(setAudio, (error) => setAudioError(`Couldn't read the sound: ${error}`));
    latest.current = null;
    setLog([]);
    setMarks({ start: null, end: null });
    setMode("mark");
    stopAt.current = null;
    setActiveLights([]);
    reset();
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
      if (!replaying.current && v.readyState >= 2 && !v.seeking && (v.currentTime !== lastTime || redo.current)) {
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
          [reading.left, reading.right].forEach((fencer, side) => {
            const keypoints = matches[side] >= 0 ? poses[matches[side]].keypoints : null;
            // shoulder and wrist of the weapon arm
            const [shoulder, wrist] = (hands.current[side] === "left" ? [5, 9] : [6, 10]).map((i) => keypoints?.[i]);
            const torso = tracks.current[side].at.size;
            const seen = shoulder && wrist && torso && (shoulder.score ?? 0) >= MIN_SCORE && (wrist.score ?? 0) >= MIN_SCORE;
            arms.current[side].push({
              time: lastTime,
              wrist: seen ? { x: (wrist.x - shoulder.x) / torso, y: (wrist.y - shoulder.y) / torso } : null,
              angle: elbows[side],
              advancing: (fencer.velocity ?? 0) > 0.04,
            });
          });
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
    <div className="ref">
      <p style={{ marginTop: 0 }}>
        <a href="#" style={{ color: "inherit" }}>Back to scoreboard</a>
      </p>
      <label
        className={dragging ? "drop over" : "drop"}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const file = e.dataTransfer.files[0];
          if (file) load(file);
        }}
      >
        <strong>{fileName || "Drop a bout clip here"}</strong>
        <span>{fileName ? "Drop or click to choose another" : "or click to choose a video"}</span>
        <input
          type="file"
          accept="video/*"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) load(file);
            e.target.value = ""; // lets the same file be chosen again
          }}
        />
      </label>
      {converting && <p>{converting}</p>}
      <video
        ref={video}
        onSeeked={() => {
          if (replaying.current) return;
          tracks.current = [];
          latest.current = null;
          redo.current = true;
          setPicked(0);
          resetMovement();
        }}
        src={src || undefined}
        controls
        playsInline
        style={{ width: "100%", maxWidth: 640, display: "block", margin: "0 auto" }}
      />
      <div style={{ display: "flex", justifyContent: "center", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
        {mode === "mark" ? (
          <>
            <button disabled={!src} onClick={() => {
              setLog([]);
              setMarks({ start: video.current!.currentTime, end: null });
            }}>
              Mark allez
            </button>
            <button
              disabled={marks.start === null}
              onClick={() => {
                const time = video.current!.currentTime;
                if (time > marks.start!) setMarks({ ...marks, end: time });
              }}
            >
              Mark lights
            </button>
            <button disabled={marks.end === null} onClick={trackExchange}>
              Track this exchange
            </button>
          </>
        ) : (
          <>
            <button disabled={picked < 2 || reviewing} onClick={playExchange}>Play exchange</button>
            <button onClick={trackExchange}>Restart exchange</button>
            <button onClick={backToMarking}>New touch</button>
          </>
        )}
      </div>
      <div style={{ fontSize: 12, opacity: 0.75, marginTop: 4 }}>
        Allez: {marks.start === null ? "not marked" : `${marks.start.toFixed(2)}s`}, lights:{" "}
        {marks.end === null ? "not marked" : `${marks.end.toFixed(2)}s`}
      </div>
      <p style={{ textAlign: "center", margin: "10px 0 0" }}>
        {picked === 0 ? "Pause, then tap the left fencer" : picked === 1 ? "Now tap the right fencer" : status}{" "}
        {picked > 0 && <button onClick={reset}>Pick again</button>}
      </p>
      <canvas ref={canvas} onClick={pick} style={{ width: "100%", maxWidth: 640, display: "block", margin: "8px auto 0" }} />
      <p style={{ textAlign: "center", margin: "8px 0" }}>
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
      {clicks && mode === "track" && (
        <section className="card">
          <strong>Blade contact decisions</strong>
          <ul style={{ listStyle: "none", padding: 0 }}>
          {clicks.map((time) => {
            const reached = (arms.current[0][arms.current[0].length - 1]?.time ?? 0) >= time + 0.12;
            const speed = (side: 0 | 1) => snap(arms.current[side], time)?.toFixed(1) ?? "?";
            return (
              <li key={time}>
                {time.toFixed(2)}s:{" "}
                {reached ? `${judge(arms.current, time)} (wrist speed: left ${speed(0)}, right ${speed(1)})` : "not tracked yet"}{" "}
                {reached && (
                  <>
                    <button onClick={() => listen(time)}>Replay</button>{" "}
                    <button onClick={() => listen(time, 0.25)}>Replay slow</button>
                    <div style={{ marginTop: 4 }}>
                      {effective[time] ? (
                        <>
                          {CALLS.find(({ call }) => JSON.stringify(call) === JSON.stringify(effective[time]))?.label}
                          {calls[time] ? " (your answer)" : carried.has(time) ? " (carried over)" : " (automatic)"}{" "}
                          <button className="small" onClick={() => setEditing(editing === time ? null : time)}>
                            {editing === time ? "Cancel" : "Wrong"}
                          </button>
                        </>
                      ) : (
                        <strong>Unsure: which was it?</strong>
                      )}
                    </div>
                    {(!effective[time] || editing === time) && (
                    <div style={{ display: "flex", justifyContent: "center", flexWrap: "wrap", gap: 6, margin: "4px 0 10px" }}>
                      {CALLS.map(({ label, call }) => {
                        const chosen = JSON.stringify(effective[time]) === JSON.stringify(call);
                        return (
                          <button
                            key={label}
                            aria-pressed={chosen}
                            onClick={() => {
                              setCalls((old) => ({ ...old, [time]: call }));
                              setEditing(null);
                            }}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                    )}
                  </>
                )}
              </li>
            );
          })}
          </ul>
          {clicks.length === 0 && <div>No blade contacts found.</div>}
        </section>
      )}
      {audioError && <p>{audioError}</p>}
      {clicks && mode === "mark" && (
        <div style={{ display: "flex", justifyContent: "center", flexWrap: "wrap", gap: 8, marginTop: 8, alignItems: "center" }}>
          <span>{clicks.length ? "Possible blade contact:" : "No clicks found in this exchange."}</span>
          {clicks.map((time) => (
            <button key={time} onClick={() => listen(time)}>
              {time.toFixed(2)}s
            </button>
          ))}
        </div>
      )}
      <section className="card">
        <strong>Live movement (positive = advancing, negative = retreating)</strong>
        <div style={{ display: "flex", justifyContent: "center", flexWrap: "wrap", gap: 16, marginTop: 8 }}>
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
      <section className="card">
        <strong>Right of way</strong>
        <div style={{ marginTop: 6, fontSize: 18, fontWeight: 700 }}>
          {shown.prediction === "left"
            ? "Left fencer has right of way"
            : shown.prediction === "right"
              ? "Right fencer has right of way"
              : "Right of way not assigned yet"}
        </div>
        <div style={{ marginTop: 6 }}>{shown.status}</div>
        <div style={{ fontSize: 12, opacity: 0.75, marginTop: 4 }}>
          <strong>Reasoning:</strong> {shown.reason}
        </div>
        <div style={{ fontSize: 12, opacity: 0.75, marginTop: 4 }}>
          Detects a bent-to-extended weapon arm while advancing. This is a video-based estimate,
          separate from the lights recorded below.
        </div>
      </section>
      <section className="card">
        <strong>Scoring-machine lights</strong>
        <div style={{ fontSize: 12, opacity: 0.75, margin: "4px 0 10px" }}>
          Select every light that was on. You can select multiple lights or none.
        </div>
        <div style={{ display: "flex", justifyContent: "center", flexWrap: "wrap", gap: 12 }}>
          {["Left red", "Left white", "Right green", "Right white"].map((light) => (
            <label key={light} style={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 6 }}>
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
        {unanswered > 0 && <p>Answer the unsure blade contacts before recording.</p>}
        <div style={{ marginTop: 10 }}>
          <button onClick={endExchange} disabled={picked < 2 || unanswered > 0} style={{ marginRight: 8 }}>
            Record lights
          </button>
        </div>
      </section>
      {log.length > 0 && <section className={`card result ${log[0].touch.startsWith("Left") ? "left" : log[0].touch.startsWith("Right") ? "right" : ""}`}>
        {log.map((x, i) => (
          <div key={i}>
            Lights: {x.lights.length ? x.lights.join(" + ") : "None"} at {x.time.toFixed(2)}s:
            <div>Left: displacement {signed(x.movement.left.displacement)}, velocity {signed(x.movement.left.velocity)} torso lengths/sec ({movementLabel(x.movement.left.velocity)})</div>
            <div>Right: displacement {signed(x.movement.right.displacement)}, velocity {signed(x.movement.right.velocity)} torso lengths/sec ({movementLabel(x.movement.right.velocity)})</div>
            <div>Distance change: {signed(x.movement.distanceChange)} torso lengths</div>
            <div className="verdict">Touch: {x.touch}</div>
            <div>Reasoning: {x.touchReason}</div>
          </div>
        ))}
      </section>}
    </div>
  );
}
import { useEffect, useState } from "react";
 
const KEY = "fencing-timer";
const STEP = 10_000; // ms per -/+ tap
const MAX = 10 * 60_000;
const DEFAULT = 3 * 60_000; // one period
 
function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (s && Number.isFinite(s.length) && Number.isFinite(s.left)) return s as { length: number; left: number };
  } catch {
    // unreadable or blocked storage: start fresh
  }
  return { length: DEFAULT, left: DEFAULT };
}
 
export default function Timer() {
  const [time, setTime] = useState(load); // length = what Reset goes back to
  const [endsAt, setEndsAt] = useState<number | null>(null); // null = stopped
  const running = endsAt !== null;
 
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(time));
    } catch {
      // storage unavailable: the time just won't survive a refresh
    }
  }, [time]);
 
  // count from the clock, so a slow or backgrounded tab doesn't drift
  useEffect(() => {
    if (endsAt === null) return;
    const id = setInterval(() => {
      const left = Math.max(0, endsAt - Date.now());
      setTime((t) => ({ ...t, left }));
      if (left === 0) {
        setEndsAt(null);
        navigator.vibrate?.(500);
      }
    }, 100);
    return () => clearInterval(id);
  }, [endsAt]);
 
  const toggle = () => {
    if (endsAt === null) {
      setEndsAt(Date.now() + time.left);
    } else {
      setTime({ ...time, left: Math.max(0, endsAt - Date.now()) });
      setEndsAt(null);
    }
  };
 
  const adjust = (by: number) => {
    const next = Math.min(MAX, Math.max(STEP, time.left + by));
    setTime({ length: next, left: next });
  };
 
  const seconds = Math.ceil(time.left / 1000);
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
 
  return (
    <div className="timer">
      <button aria-label="Remove 10 seconds" onClick={() => adjust(-STEP)} disabled={running || time.left <= STEP}>
        −10s
      </button>
      <span role="timer" className={time.left === 0 ? "done" : ""}>{clock}</span>
      <button aria-label="Add 10 seconds" onClick={() => adjust(STEP)} disabled={running || time.left >= MAX}>
        +10s
      </button>
      <button className="toggle" onClick={toggle} disabled={time.left === 0}>
        {running ? "Stop" : "Start"}
      </button>
      <button onClick={() => setTime({ ...time, left: time.length })} disabled={running || time.left === time.length}>
        Reset time
      </button>
    </div>
  );
}
 
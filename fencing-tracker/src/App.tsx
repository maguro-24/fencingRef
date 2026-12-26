import { useEffect, useState } from "react";
import { addTouch, newBout, rename, score, undo, type Bout, type Side } from "./scoring";
import Timer from "./Timer";
import "./App.css";

const KEY = "fencing-bout";

function load(): Bout {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (saved?.names && Array.isArray(saved.touches)) return saved;
  } catch {
    // unreadable or blocked storage: start fresh
  }
  return newBout();
}

export default function App() {
  const [bout, setBout] = useState<Bout>(load);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(bout));
    } catch {
      // storage unavailable: the bout just won't survive a refresh
    }
  }, [bout]);

  const [confirming, setConfirming] = useState(false);

  const fencer = (side: Side) => (
    <section className={`fencer ${side}`}>
      <input
        aria-label={`${side} fencer name`}
        value={bout.names[side]}
        onChange={(e) => setBout(rename(bout, side, e.target.value))}
      />
      <output>{score(bout, side)}</output>
      <button onClick={() => setBout(addTouch(bout, side))}>Add point</button>
    </section>
  );

  return (
    <main>
      <Timer />
      <div className="strip">
        {fencer("left")}
        {fencer("right")}
      </div>
      <a href="#movenet" style={{ color: "inherit", textAlign: "center", padding: "0.75rem" }}>
        Open video referee
      </a>
      <nav>
        {confirming ? (
          <>
            <button onClick={() => setConfirming(false)}>Keep score</button>
            <button
              className="danger"
              onClick={() => {
                setBout(newBout(bout.names));
                setConfirming(false);
              }}
            >
              Yes, reset
            </button>
          </>
        ) : (
          <>
            <button onClick={() => setBout(undo(bout))} disabled={!bout.touches.length}>
              Undo
            </button>
            <button onClick={() => setConfirming(true)} disabled={!bout.touches.length}>
              Reset score
            </button>
          </>
        )}
      </nav>
    </main>
  );
}
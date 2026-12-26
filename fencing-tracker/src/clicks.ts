// plain logic: find short, sharp, high-pitched sounds, such as blade contact
const RATIO = 8; // how far above the background a click must be; lower finds more
const FLOOR = 0.02; // ignore anything quieter than this
const GAP = 0.15; // seconds: keep only the loudest hit this close together
const ECHO = 0.65; // seconds after a click in which quieter hits count as its echo
const MAX_LENGTH = 0.07; // seconds a sound may stay loud; squeaks last longer than clicks
const ECHO_LEVEL = 0.5; // a new hit in that time must be this loud compared with the click

export function findClicks(samples: Float32Array, sampleRate: number, from: number, to: number): number[] {
  const size = Math.round(sampleRate * 0.005);
  const first = Math.max(0, Math.floor((from * sampleRate) / size));
  const last = Math.min(Math.floor(samples.length / size), Math.ceil((to * sampleRate) / size));
  const loudness: number[] = [];
  for (let w = first; w < last; w++) {
    let sum = 0;
    // the difference between neighboring samples removes low sounds like footsteps
    for (let i = Math.max(1, w * size); i < (w + 1) * size; i++) sum += (samples[i] - samples[i - 1]) ** 2;
    loudness.push(Math.sqrt(sum / size));
  }

  const around = (i: number, seconds: number) => {
    const n = Math.round((seconds * sampleRate) / size);
    return loudness.slice(Math.max(0, i - n), i + n + 1);
  };

  const clicks: number[] = [];
  let previous = 0; // loudness of the last click kept
  loudness.forEach((value, i) => {
    if (value < FLOOR || value < Math.max(...around(i, GAP))) return;
    const nearby = around(i, 0.25).sort((a, b) => a - b);
    if (value < RATIO * nearby[Math.floor(nearby.length / 2)]) return;
    const loud = around(i, 0.1).filter((v) => v > value * 0.4).length;
    if ((loud * size) / sampleRate > MAX_LENGTH) return;
    const time = ((first + i) * size) / sampleRate;
    const since = clicks.length ? time - clicks[clicks.length - 1] : Infinity;
    if (since <= GAP || (since <= ECHO && value < ECHO_LEVEL * previous)) return;
    clicks.push(time);
    previous = value;
  });
  return clicks;
}

export async function readAudio(clip: Blob) {
  const context = new OfflineAudioContext(1, 1, 44100);
  const audio = await context.decodeAudioData(await clip.arrayBuffer());
  return { samples: audio.getChannelData(0), sampleRate: audio.sampleRate };
}
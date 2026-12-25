// .mov audio often won't play in browsers: copy the picture as is and re-encode the sound to AAC
import { FFmpeg } from "@ffmpeg/ffmpeg";
import { fetchFile, toBlobURL } from "@ffmpeg/util";

const CORE = "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm";

export async function playable(file: File): Promise<Blob> {
  if (!file.name.toLowerCase().endsWith(".mov")) return file;
  const ffmpeg = new FFmpeg();
  try {
    await ffmpeg.load({
      coreURL: await toBlobURL(`${CORE}/ffmpeg-core.js`, "text/javascript"),
      wasmURL: await toBlobURL(`${CORE}/ffmpeg-core.wasm`, "application/wasm"),
    });
    await ffmpeg.writeFile("in.mov", await fetchFile(file));
    const code = await ffmpeg.exec([
      "-i", "in.mov", "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "copy", "-c:a", "aac", "out.mp4",
    ]);
    if (code !== 0) throw new Error(`ffmpeg exited with code ${code}`);
    const data = await ffmpeg.readFile("out.mp4");
    return new Blob([data as BlobPart], { type: "video/mp4" });
  } finally {
    ffmpeg.terminate();
  }
}
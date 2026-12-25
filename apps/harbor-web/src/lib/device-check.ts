import { createIndexedDbAttemptItemStateStore } from "./attempt-journal";

// A random, resettable browser-local marker. No hardware or network identifiers.
export async function secureDevice(assignmentId: string) {
  const key = "qflow.readiness.device." + assignmentId;
  const device = localStorage.getItem(key) ?? crypto.randomUUID();
  localStorage.setItem(key, device);
  const test = "probe_" + crypto.randomUUID();
  const store = createIndexedDbAttemptItemStateStore();
  await store.write(test, { marker: device });
  const verified = await store.read(test);
  await store.write(test, {});
  if (verified.marker !== device || localStorage.getItem(key) !== device)
    throw Error("Storage check failed");
  return { device, configuration: "" };
}

// Short spoken-free playback test. Generate the PCM samples locally.
export function soundSample() {
  const count = 4800;
  const data = new Uint8Array(count + 44);
  const view = new DataView(data.buffer);
  const put = (pos: number, value: number) => view.setUint32(pos, value, true);
  const tag = (pos: number, s: string) => data.set(new TextEncoder().encode(s), pos);
  tag(0, "RIFF");
  put(4, count + 36);
  tag(8, "WAVEfmt ");
  put(16, 16);
  put(20, 65537);
  put(24, 8000);
  put(28, 8000);
  put(32, 524289);
  tag(36, "data");
  put(40, count);
  for (let i = 0; i < count; i++)
    data[44 + i] = 128 + 40 * Math.sin(i * 0.35) * Math.sin((Math.PI * i) / count);
  return "data:audio/wav;base64," + btoa(String.fromCharCode(...data));
}

export function supportsMedia({ audio, video }: { audio: string[]; video: string[] }) {
  const player = document.createElement("audio");
  const screen = document.createElement("video");
  return audio.every((t) => !!player.canPlayType(t)) && video.every((t) => !!screen.canPlayType(t));
}

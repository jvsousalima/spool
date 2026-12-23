/** Reads and slices away from the page, so that it never freezes. */
import { betterSide, inspect, type Better, type Part } from '../engine/inspect';
import { turned, weld, type Mesh, type Turn } from '../engine/mesh';
import { MATERIALS, type MaterialName, type Quality } from '../engine/profile';
import { NotReadable, read } from '../engine/read';
import { speak, t, type Language } from '../language';
import { profileOf } from '../shop/order';

export interface Ask { job: number; file?: { name: string; bytes: Uint8Array }; turn?: Turn; material: MaterialName; quality: Quality; infill: number; language: Language }
export type Answer =
  | { job: number; kind: 'mesh'; corners: Float32Array; faces: Uint32Array | Int32Array; turn?: Turn }
  | { job: number; kind: 'part'; part: Part; took: number }
  | { job: number; kind: 'better'; better: Better | null }
  | { job: number; kind: 'error'; says: string };

const page = self as unknown as { postMessage(answer: Answer, give?: Transferable[]): void; onmessage: ((event: MessageEvent<Ask>) => void) | null };
let mesh: Mesh | undefined;
let waiting: Ask | undefined;
const breathe = () => new Promise((done) => setTimeout(done));
let busy = false;

const show = (job: number, now: Mesh, turn?: Turn) => {
  const corners = Float32Array.from(now.corners), faces = Uint32Array.from(now.faces);
  page.postMessage({ job, kind: 'mesh', corners, faces, ...(turn ? { turn } : {}) }, [corners.buffer, faces.buffer]);
};

async function work() {
  busy = true;
  // Only the last thing that was asked matters.
  for (let ask = waiting; ask; ask = waiting) {
    waiting = undefined;
    const { job, file, turn, material: name } = ask;
    speak(ask.language);
    try {
      const began = performance.now();
      if (file) {
        mesh = undefined;
        mesh = weld(read(file.name, file.bytes));
        show(job, mesh);
      }
      if (!mesh) continue;
      if (turn) {
        mesh = turned(mesh, turn);
        show(job, mesh, turn);
      }
      const profile = profileOf({ ...ask, colour: '', pieces: 1 }), material = MATERIALS[name];
      const part = inspect(mesh, profile, material);
      page.postMessage({ job, kind: 'part', part, took: performance.now() - began });
      await breathe();
      if (waiting) continue;
      page.postMessage({ job, kind: 'better', better: betterSide(mesh, profile, material, part) });
    } catch (error) {
      page.postMessage({ job, kind: 'error', says: error instanceof NotReadable ? error.message : t('Something went wrong while reading this file. Try to export it again as STL.', 'Algo deu errado ao ler este arquivo. Tente exportar de novo como STL.') });
    }
    await breathe();
  }
  busy = false;
}

page.onmessage = ({ data }) => {
  // A file that nobody looked at yet can't be lost when the options change right after it.
  waiting = !data.file && waiting ? { ...waiting, ...data, ...(waiting.file ? { file: waiting.file } : {}) } : data;
  if (!busy) void work();
};

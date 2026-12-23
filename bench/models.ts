/**
 * Downloads printable parts from open repositories, to compare the estimate with a real slicer.
 * They stay on this computer: only the addresses are in this repository.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

export interface Source { repo: string; commit: string; license: string; paths: string[] }
export const nameOf = (repo: string, path: string) => `${repo.split('/')[1]}--${path.split('/').at(-1)!.replace(/\.stl$/i, '').replace(/[^\w.-]+/g, '_')}`;

if (process.argv[1]?.endsWith('models.ts')) {
  mkdirSync('bench/cache/models', { recursive: true });
  const sources: Source[] = JSON.parse(readFileSync('bench/models.json', 'utf8'));
  for (const { repo, commit, paths } of sources) {
    let got = 0;
    for (const path of paths) {
      const file = `bench/cache/models/${nameOf(repo, path)}.stl`;
      if (existsSync(file)) { got++; continue; }
      const address = `https://raw.githubusercontent.com/${repo}/${commit}/${path.split('/').map(encodeURIComponent).join('/')}`;
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const response = await fetch(address, { signal: AbortSignal.timeout(60_000) });
          if (!response.ok) { console.log(path, response.status); break; }
          writeFileSync(file, Buffer.from(await response.arrayBuffer()));
          got++;
          break;
        } catch { await new Promise((go) => setTimeout(go, 1000 * 2 ** attempt)); }
      }
    }
    console.log(repo, got);
  }
}

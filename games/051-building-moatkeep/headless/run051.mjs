// 80シード×4組を nproc 並列で回して1つの JSON にまとめる。
//   node headless/run051.mjs [出力.json] [--tune ...] [--strategies ...]   （組は環境変数 SEED_GROUPS=321-400,401-480,... で変えられる）
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
const out = process.argv[2] ?? 'run051.json';
const extra = process.argv.slice(3);
const groups = process.env.SEED_GROUPS ? process.env.SEED_GROUPS.split(',') : ['1-80', '81-160', '161-240', '241-320'];
const par = Math.max(1, Math.min(groups.length, cpus().length));
const res = {};
let next = 0;
async function worker() {
  while (next < groups.length) {
    const g = groups[next++];
    const txt = await new Promise((ok, ng) => {
      const p = spawn('npx', ['tsx', 'headless/simulate.ts', '--seeds', g, '--runs', ...extra]);
      let b = '';
      p.stdout.on('data', (d) => (b += d));
      p.stderr.on('data', (d) => process.stderr.write(d));
      p.on('close', (c) => (c ? ng(new Error('exit ' + c)) : ok(b)));
    });
    res[g] = JSON.parse(txt);
  }
}
await Promise.all(Array.from({ length: par }, worker));
writeFileSync(out, JSON.stringify(res));
console.log('wrote', out);

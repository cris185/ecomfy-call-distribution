import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';

/**
 * Runs the whole suite N times in a row (default 10) and fails if any run fails.
 * Usage: pnpm test:repeat [runs]
 */
const runs = Number(process.argv[2] ?? 10);
if (!Number.isInteger(runs) || runs < 1) throw new Error(`invalid run count: ${process.argv[2]}`);

const results: Array<{ run: number; ok: boolean; seconds: number; summary: string }> = [];
for (let run = 1; run <= runs; run += 1) {
  const started = performance.now();
  const outcome = spawnSync('vitest', ['run', '--reporter=dot'], { encoding: 'utf8', shell: true });
  const output = `${outcome.stdout}${outcome.stderr}`.replace(/\u001b\[[0-9;]*m/g, '');
  const summary = output.split('\n').find((line) => line.trim().startsWith('Tests')) ?? 'no summary';
  const ok = outcome.status === 0;
  const seconds = (performance.now() - started) / 1000;
  results.push({ run, ok, seconds, summary: summary.trim() });
  console.log(`run ${String(run).padStart(2)}/${runs}  ${ok ? 'PASS' : 'FAIL'}  ${seconds.toFixed(1)}s  ${summary.trim()}`);
  if (!ok) console.log(output);
}

const failed = results.filter((result) => !result.ok).length;
console.log(`\n${runs - failed}/${runs} runs passed.`);
process.exitCode = failed === 0 ? 0 : 1;

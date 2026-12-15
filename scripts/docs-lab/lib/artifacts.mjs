import { cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git } from './proc.mjs';
import { modelFrom, readEvents } from './transcript.mjs';

/**
 * Parse a unified diff into `path -> { added, status }`. Paths come from `diff --git a/… b/…`;
 * CRLF is stripped; `added` holds the text of added lines (without the leading `+`).
 */
export function parseDiff(patch) {
  const files = new Map();
  let cur = null; let inHunk = false;
  for (const raw of String(patch).split('\n')) {
    const line = raw.replace(/\r$/, '');
    const head = /^diff --git a\/(.+) b\/(.+)$/.exec(line);
    if (head) { cur = { added: [], status: 'modified' }; files.set(head[2], cur); inHunk = false; continue; }
    if (!cur) continue;
    if (line.startsWith('@@')) { inHunk = true; continue; }
    if (inHunk) { if (line.startsWith('+')) cur.added.push(line.slice(1)); continue; }
    if (line.startsWith('new file mode')) cur.status = 'added';
    else if (line.startsWith('deleted file mode')) cur.status = 'deleted';
  }
  return files;
}

/**
 * Save one trial: transcript, stderr, result.json, the diff against `baselineSha` (staged, no
 * rename detection, so a move reads as delete + add) and copies of the final `src/` and `docs/`.
 */
export function collectArtifacts({ repo, baselineSha, outDir, run, status, meta }) {
  if (existsSync(outDir)) throw new Error(`refusing existing output directory: ${outDir}`);
  mkdirSync(outDir, { recursive: true });
  git(repo, ['add', '-A']);
  const patch = git(repo, ['diff', '--cached', '--no-renames', '--no-color', '--no-ext-diff', '--src-prefix=a/', '--dst-prefix=b/', baselineSha]);
  const headMoved = git(repo, ['rev-parse', 'HEAD']).trim() !== baselineSha;
  writeFileSync(join(outDir, 'transcript.jsonl'), run.stdout);
  writeFileSync(join(outDir, 'stderr.txt'), run.stderr);
  writeFileSync(join(outDir, 'diff.patch'), patch);
  const result = {
    tool: meta.tool, task: meta.task, trial: meta.trial, status, code: run.code, timedOut: run.timedOut,
    durationMs: run.durationMs, cliVersion: meta.cliVersion, model: modelFrom(readEvents(run.stdout)),
    kitSha: meta.kitSha, baselineSha, headMoved,
  };
  writeFileSync(join(outDir, 'result.json'), `${JSON.stringify(result, null, 2)}\n`);
  for (const d of ['src', 'docs']) {
    if (existsSync(join(repo, d))) cpSync(join(repo, d), join(outDir, d), { recursive: true });
  }
}

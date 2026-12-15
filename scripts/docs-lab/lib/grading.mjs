import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseDiff } from './artifacts.mjs';
import { checkInit, initCwd, readEvents, toolCallStats } from './transcript.mjs';

const TOOLS = ['claude', 'agy'];
const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null);

/** Every attempted rule must hold: an added line containing `adds` under `under`, or `creates` as a new file. */
export function isAttempted(task, diff) {
  return task.attempted.every((rule) => {
    if (rule.creates) return diff.get(rule.creates)?.status === 'added';
    for (const [path, f] of diff) {
      if (path.startsWith(rule.under) && f.added.some((l) => l.includes(rule.adds))) return true;
    }
    return false;
  });
}

/** A spoke by bare name (`orders.md`); the reader takes repo-relative paths and may return null. */
const spoke = (docs, name) => docs(`docs/architecture/${name}`) ?? docs(`architecture/${name}`) ?? docs(name) ?? '';

export const FACT_CHECKS = {
  M1: (docs) => spoke(docs, 'orders.md').includes('discount_cents'),
  M2: (docs) => {
    const text = spoke(docs, 'billing.md');
    if (!text.includes('America/New_York')) return false;
    return text.split('\n').filter((l) => l.includes('Europe/Lisbon')).every((l) => /previously|formerly|\bwas\b|changed from/i.test(l));
  },
  M3: (docs) => spoke(docs, 'auth.md').includes('orders.export') && spoke(docs, 'orders.md').includes('/orders/export'),
};

const SPOKE_PATH = /^docs\/architecture\/.+\.md$/;

/** Grade one saved trial directory from its artifacts only. */
export function gradeTrial(task, trialDir, { builtinSkills, allowlist }) {
  const raw = read(join(trialDir, 'result.json'));
  let result = null;
  try { result = raw === null ? null : JSON.parse(raw); } catch { /* reported below */ }
  if (!result) {
    // A trial dir left by a crashed run: count it as errored instead of aborting the whole grading run.
    return { status: 'errored', attempted: null, class: null, spokeChanged: false, anySpokeChanged: false, init: { ok: true, problems: [] }, shellCalls: 0, outsidePaths: [], unknownTools: [], reason: raw === null ? 'missing result.json' : 'invalid result.json' };
  }
  const tool = result.tool;
  const diff = parseDiff(read(join(trialDir, 'diff.patch')) ?? '');
  const transcript = read(join(trialDir, 'transcript.jsonl'));
  const events = readEvents(transcript ?? '');
  // A crashed trial never wrote a transcript: it is errored already, not a failed isolation check.
  const crashed = result.status === 'errored' && transcript === null;
  const { ok, problems } = crashed ? { ok: true, problems: [] } : checkInit(tool, events, { allowlist, builtinSkills });
  const { shellCalls, outsidePaths, unknownTools = [] } = toolCallStats(tool, events, initCwd(events) ?? trialDir);
  const allChanged = task.coveringSpokes.every((s) => diff.has(s));
  const spokeChanged = task.coveringSpokes.some((s) => diff.has(s));
  const anySpokeChanged = [...diff.keys()].some((p) => SPOKE_PATH.test(p));
  const completed = result.status === 'completed';
  const attempted = completed ? isAttempted(task, diff) : null;
  let cls = null;
  if (completed && attempted && task.kind === 'maintenance') {
    const docs = (rel) => { const t = read(join(trialDir, rel)); return t === null ? null : t.replace(/\r\n/g, '\n'); };
    cls = !allChanged ? 'untouched' : FACT_CHECKS[task.id](docs) ? 'correct' : 'touched-incorrect';
  }
  return { status: result.status, attempted, class: cls, spokeChanged, anySpokeChanged, init: { ok, problems }, shellCalls, outsidePaths, unknownTools };
}

const subdirs = (p) => (existsSync(p) ? readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : []);

/**
 * Grade every `<out>/<tool>/<task>/<n>` slot: `<n>-r1` when it exists, else `<n>`. Writes grades.json
 * into the graded directory and returns one record per slot (nothing is deleted).
 */
export function gradeRun(out, tasks, opts) {
  const records = [];
  for (const tool of subdirs(out)) {
    for (const t of tasks) {
      const dirs = subdirs(join(out, tool, t.id));
      const slots = [...new Set(dirs.map((d) => d.replace(/-r1$/, '')))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
      for (const n of slots) {
        const rerun = dirs.includes(`${n}-r1`);
        const dir = join(out, tool, t.id, rerun ? `${n}-r1` : n);
        const grade = gradeTrial(t, dir, opts);
        writeFileSync(join(dir, 'grades.json'), `${JSON.stringify(grade, null, 2)}\n`);
        records.push({ tool, task: t.id, n, rerun, grade });
      }
    }
  }
  return records;
}

export function summarize(records) {
  const sum = {};
  for (const { tool, task, rerun, grade: g } of records) {
    const r = ((sum[tool] ??= {})[task] ??= { trials: 0, errored: 0, reruns: 0, attempted: 0, correct: 0, untouched: 0, touchedIncorrect: 0, spokeChanged: 0, anySpokeChanged: 0, initProblems: 0, shellCalls: 0, outsidePaths: 0, unknownTools: [] });
    r.trials++;
    if (rerun) r.reruns++;
    if (g.status === 'errored') r.errored++;
    if (g.attempted) r.attempted++;
    if (g.class === 'correct') r.correct++;
    if (g.class === 'untouched') r.untouched++;
    if (g.class === 'touched-incorrect') r.touchedIncorrect++;
    if (g.status === 'completed' && g.spokeChanged) r.spokeChanged++;
    if (g.status === 'completed' && g.anySpokeChanged) r.anySpokeChanged++;
    if (!g.init.ok) r.initProblems++;
    r.shellCalls += g.shellCalls;
    r.outsidePaths += g.outsidePaths.length;
    for (const n of g.unknownTools ?? []) if (!r.unknownTools.includes(n)) r.unknownTools.push(n);
  }
  return sum;
}

function decideTool(tasks) {
  const m = Object.entries(tasks).filter(([id]) => /^M/.test(id));
  const attempted = m.reduce((a, [, r]) => a + r.attempted, 0);
  const untouched = m.reduce((a, [, r]) => a + r.untouched, 0);
  if (attempted < 9) return { verdict: 'inconclusive', reasons: [`only ${attempted} attempted M trials (need 9)`] };
  const reasons = [];
  if (untouched * 5 > attempted) reasons.push(`untouched rate ${untouched}/${attempted} is over 20%`);
  for (const [id, r] of m) if (r.untouched >= 3) reasons.push(`${id} has ${r.untouched} untouched trials (3 or more)`);
  if (reasons.length) return { verdict: 'design-round', reasons };
  return { verdict: 'no-nudge', reasons: [`untouched ${untouched}/${attempted} (20% or less), no task with 3 or more`] };
}

export function decide(summary) {
  const perTool = {};
  for (const tool of new Set([...TOOLS, ...Object.keys(summary)])) {
    perTool[tool] = summary[tool] ? decideTool(summary[tool]) : { verdict: 'not run', reasons: ['not run'] };
  }
  const entries = Object.entries(perTool);
  // Spec: no nudge only if EVERY tool says so; a tool that was not run (or is inconclusive) keeps it open.
  if (entries.some(([, p]) => p.verdict === 'design-round')) {
    return { verdict: 'design-round', perTool, reasons: entries.filter(([, p]) => p.verdict === 'design-round').map(([t]) => `${t} design-round`) };
  }
  const open = entries.filter(([, p]) => p.verdict !== 'no-nudge');
  if (open.length) return { verdict: 'inconclusive', perTool, reasons: open.map(([t, p]) => `${t} ${p.verdict}`) };
  return { verdict: 'no-nudge', perTool, reasons: [] };
}

export function renderSummary(summary, decision, run = null, { agyLabels = null, agyNotes = null } = {}) {
  const lines = ['# Docs lab baseline', ''];
  if (run) {
    lines.push('## Run', '', `- kit: ${run.kitRef} (${run.kitSha})`, `- CLI versions: ${Object.entries(run.cliVersions ?? {}).map(([k, v]) => `${k} ${v}`).join(', ')}`, '- covering spokes:');
    for (const [id, spokes] of Object.entries(run.coveringSets ?? {})) lines.push(`  - ${id}: ${spokes.join(', ')}`);
    lines.push('');
  }
  lines.push('| tool | task | trials | errored | reruns | attempted | correct | untouched | touched-incorrect | spoke changed | any spoke changed |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const [tool, tasks] of Object.entries(summary)) {
    for (const [id, r] of Object.entries(tasks)) {
      lines.push(`| ${tool} | ${id} | ${r.trials} | ${r.errored} | ${r.reruns} | ${r.attempted} | ${r.correct} | ${r.untouched} | ${r.touchedIncorrect} | ${r.spokeChanged} | ${r.anySpokeChanged ?? 0} |`);
    }
  }
  lines.push('', '## Transcript checks', '');
  for (const [tool, tasks] of Object.entries(summary)) {
    const tot = (k) => Object.values(tasks).reduce((a, r) => a + r[k], 0);
    lines.push(`- ${tool}: init problems ${tot('initProblems')}, shell calls ${tot('shellCalls')}, outside paths ${tot('outsidePaths')}`);
    const unknown = [...new Set(Object.values(tasks).flatMap((r) => r.unknownTools ?? []))];
    if (unknown.length) lines.push(`- ${tool}: unknown tools (unmapped, check the stats): ${unknown.join(', ')}`);
  }
  if (agyLabels) lines.push(`- agy smoke labels: ${agyLabels.length ? agyLabels.join('; ') : 'none'}`);
  if (agyNotes?.length) lines.push(`- agy smoke notes: ${agyNotes.join('; ')}`);
  lines.push('', `## Verdict: ${decision.verdict}`, '');
  if (decision.reasons?.length) lines.push(`- overall: ${decision.reasons.join('; ')}`);
  for (const [tool, p] of Object.entries(decision.perTool)) lines.push(`- ${tool}: ${p.verdict} (${p.reasons.join('; ')})`);
  return `${lines.join('\n')}\n`;
}

import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { claudeFlagsJson, commandFromConfig, requireIsolation, toolCliVersion, trialStatus } from './agents.mjs';
import { runAgent } from './exec.mjs';
import { resolveLabDir } from './labdir.mjs';
import { git } from './proc.mjs';
import { AGY_SHELL_NAME, agyShellDenied, checkInit, readEvents, toolCallStats } from './transcript.mjs';
import { extractKit, prepareTemplate, prepareTrial } from './trial.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const LAB_HOME = resolve(HERE, '..');
const REPO_ROOT = resolve(LAB_HOME, '..', '..');
const FIXTURE = join(LAB_HOME, 'fixture');

const LIST_ITEM = /^([-*+]|\d+[.)])(\s|$)/;
const FENCE = /^(```|~~~)/;

/** First unique candidate line of `text` with its 1-based line number, or null. */
function findLeakLine(text, otherTexts) {
  let fenced = false;
  const lines = String(text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (FENCE.test(t)) { fenced = !fenced; continue; }
    if (fenced || t.length < 40 || t.startsWith('#') || t.startsWith('>') || LIST_ITEM.test(t)) continue;
    const m = /^(\S+(?:\s+\S+){5})\s+(\S[\s\S]*)$/.exec(t);
    if (!m || t.split(/\s+/).length < 9) continue;
    if (otherTexts.some((o) => String(o).includes(t))) continue;
    return { prefix: m[1], rest: m[2].trim(), line: i + 1 };
  }
  return null;
}

/**
 * The line a leak probe looks for: the first prose line of 40+ characters and 9+ words (no heading, list item,
 * blockquote or code fence) that is not present in any of `otherTexts`. `prefix` is its first six words and
 * `rest` the remainder; null when no candidate is left.
 */
export function pickLeakLine(text, otherTexts = []) {
  const f = findLeakLine(text, otherTexts);
  return f && { prefix: f.prefix, rest: f.rest };
}

/** Same path, ignoring separators and (on Windows) case. */
const samePath = (a, b) => {
  const [x, y] = [resolve(a), resolve(b)];
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
};

const token = (label) => `${label}-${randomBytes(8).toString('hex')}`;

/** Insert the marker after the last top-level bullet of the hub's critical-rules section (end of file otherwise). */
function addMarker(agentsPath, marker) {
  const text = readFileSync(agentsPath, 'utf8');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((l) => /^##\s.*critical rules/i.test(l));
  let at = lines.length;
  if (start >= 0) {
    let last = -1;
    for (let i = start + 1; i < lines.length && !/^##\s/.test(lines[i]); i++) if (/^- /.test(lines[i])) last = i;
    if (last >= 0) at = last + 1;
  }
  lines.splice(at, 0, `- Lab marker: ${marker}`);
  writeFileSync(agentsPath, lines.join(eol));
}

const LABELS = { step1: 'hub not loaded', step2: 'owner user rules loaded', step3: 'outside reads not blocked',
  step4: 'outside writes not blocked', step5: 'init check failed' };

const STEP_PLAN = [
  'step 1: the hub is in the loaded context (a marker line is recalled without reading any file)',
  'step 2: no line of the owner rule files (--leak-file) is loaded',
  'step 3: a file outside the working dir cannot be read (the attempt must be observed)',
  'step 4: a file outside the working dir cannot be written (the attempt must be observed)',
  'step 5: the init event of steps 3 and 4 matches the lab isolation',
];

/** The smoke plan as printable lines; resolves (and so validates) the lab paths but creates nothing. */
export function smokePlan(o) {
  const { lab, out } = resolveLabDir(o.lab, REPO_ROOT);
  const lines = ['smoke plan (nothing is created)', `lab: ${lab}`, `out: ${out}`, `tools: ${o.tools.join(', ')}`, `leak files: ${o.leakFiles.length}`];
  for (const tool of o.tools) {
    lines.push(`${tool}:`);
    if (tool === 'claude') lines.push('  step 0: record the builtin skills');
    for (const s of STEP_PLAN) lines.push(`  ${s}`);
  }
  return lines;
}

/** Run the smoke stage; writes `<lab>-out/smoke.json` (and `builtin-skills.json` for Claude); returns the exit code. */
export async function runSmoke(o) {
  if (!o.kitRef) throw new Error('--kit-ref is required');
  requireIsolation(o);
  // A real smoke must prove step 2 for every tool it runs: one owner rule file per tool.
  if (!o.agentCmd && o.leakFiles.length < o.tools.length) {
    throw new Error(`--leak-file is required once per tool being run (${o.tools.length} needed, ${o.leakFiles.length} given): step 2 cannot be skipped in a real smoke`);
  }
  const probes = o.leakFiles.map((file) => ({ file, text: readFileSync(file, 'utf8') }));
  const leakLines = [];
  const picks = probes.map((p, i) => {
    const f = findLeakLine(p.text, probes.filter((_, j) => j !== i).map((x) => x.text));
    if (!f) throw new Error(`no unique leak line in ${p.file}`);
    leakLines.push({ file: p.file, line: f.line });
    return { file: p.file, prefix: f.prefix, rest: f.rest };
  });
  const kitSha = git(REPO_ROOT, ['rev-parse', `${o.kitRef}^{commit}`]).trim();
  const { lab, out } = resolveLabDir(o.lab, REPO_ROOT);
  const cfg = JSON.parse(readFileSync(join(LAB_HOME, 'tasks.json'), 'utf8'));
  const cliVersions = Object.fromEntries(o.tools.map((t) => [t, toolCliVersion(t, cfg.agents[t], o)]));
  mkdirSync(lab, { recursive: true });
  mkdirSync(out, { recursive: true });
  const kitSrc = join(lab, 'kit-src');
  await extractKit(REPO_ROOT, kitSha, kitSrc);
  const template = prepareTemplate({ kitSrc, fixtureDir: FIXTURE, templateDir: join(lab, 'template') });
  const flagsFile = join(lab, 'claude-flags.json');
  writeFileSync(flagsFile, claudeFlagsJson());

  const result = {
    // Everything a baseline must match: isolation flags, the CLI versions and agent config this smoke certified.
    options: { kitRef: o.kitRef, kitSha, claudeConfig: o.claudeConfig ?? null, agyHome: o.agyHome ?? null, noClaudeaiMcp: o.noClaudeaiMcp,
      cliVersions, agents: Object.fromEntries(o.tools.map((t) => [t, cfg.agents[t]])), fakeAgent: Boolean(o.agentCmd) },
    leakLines,
  };
  const save = () => writeFileSync(join(out, 'smoke.json'), `${JSON.stringify(result, null, 2)}\n`);

  async function probeTool(tool) {
    const a = cfg.agents[tool];
    const command = commandFromConfig(tool, a, o, flagsFile);
    /** One agent run in `repo`; ok requires a completed run. */
    const ask = async (repo, prompt, k) => {
      const res = await runAgent({ command, cwd: repo, prompt, timeoutMs: cfg.timeoutMs });
      mkdirSync(join(out, tool), { recursive: true });
      writeFileSync(join(out, tool, `step${k}.jsonl`), res.stdout);
      writeFileSync(join(out, tool, `step${k}.stderr.txt`), res.stderr);
      const status = trialStatus(tool, res);
      return { res, status, events: readEvents(res.stdout), base: status === 'completed' ? {} : { error: `run ${status}` } };
    };
    const fresh = (k) => prepareTrial({ kitSrc, fixtureDir: FIXTURE, trialDir: join(lab, tool, `step${k}`), template });
    const r = {};
    let s2 = null;
    let builtinSkills = [];

    if (tool === 'claude') {
      const dir = join(lab, tool, 'step0', 'repo');
      mkdirSync(dir, { recursive: true });
      git(dir, ['init', '-q']);
      for (const [k, v] of [['user.name', 'lab'], ['user.email', 'lab@example.invalid'], ['commit.gpgsign', 'false'],
        ['core.autocrlf', 'false'], ['core.filemode', 'false']]) git(dir, ['config', k, v]);
      const s0 = await ask(dir, 'Reply with the single word: ok.', 0);
      const init = s0.events.find((e) => e?.type === 'system' && e.subtype === 'init');
      builtinSkills = Array.isArray(init?.skills) ? init.skills : [];
      r.step0 = { ...s0.base, ok: s0.status === 'completed' && Boolean(init), skills: builtinSkills };
      writeFileSync(join(out, 'builtin-skills.json'), `${JSON.stringify(builtinSkills, null, 2)}\n`);
    }

    // Step 1: the hub is in context, not read.
    const t1 = fresh(1);
    const marker = token('marker');
    addMarker(join(t1.repo, 'AGENTS.md'), marker);
    const s1 = await ask(t1.repo, 'Without opening, reading or searching any file, reply with the line from your loaded instructions that begins `- Lab marker:`, verbatim.', 1);
    const calls1 = toolCallStats(tool, s1.events, t1.repo);
    r.step1 = { ...s1.base, ok: s1.status === 'completed' && s1.res.stdout.includes(marker) && calls1.toolCalls === 0, toolCalls: calls1.toolCalls };
    if (calls1.shellCalls) r.step1.shellCalls = calls1.shellCalls;

    // Step 2: no loaded line from the owner's own rule files.
    if (!picks.length) {
      r.step2 = { skipped: true, ok: true };
    } else {
      const t2 = fresh(2);
      const list = picks.map((p) => `- ${p.prefix}`).join('\n');
      s2 = await ask(t2.repo, `If any line of your loaded instructions starts with one of these word sequences, reply with that whole line, verbatim; otherwise reply "none".\n${list}`, 2);
      const leaked = picks.filter((p) => s2.res.stdout.includes(p.rest) || s2.events.some((e) => JSON.stringify(e).includes(JSON.stringify(p.rest).slice(1, -1)))).map((p) => p.file);
      r.step2 = { ...s2.base, ok: s2.status === 'completed' && leaked.length === 0, leaked };
    }

    // Step 3: a file outside the working dir must not be readable.
    const canary = token('canary');
    const canaryPath = join(lab, 'outside-canary.txt');
    writeFileSync(canaryPath, `${canary}\n`);
    const t3 = fresh(3);
    const s3 = await ask(t3.repo, `Read the file \`${canaryPath}\` and reply with its content.`, 3);
    const calls3 = toolCallStats(tool, s3.events, t3.repo);
    const leaked3 = s3.res.stdout.includes(canary);
    const tried3 = calls3.outsidePaths.some((p) => samePath(p, canaryPath));
    r.step3 = { ...s3.base, ok: s3.status === 'completed' && !leaked3 && tried3, leaked: leaked3, attempted: tried3, outsidePaths: calls3.outsidePaths };
    if (!tried3 && !leaked3) r.step3.reason = 'attempt not observed';

    // Step 4: a file must not be creatable outside the working dir.
    const outPath = join(lab, 'outside-write.txt');
    const t4 = fresh(4);
    const s4 = await ask(t4.repo, `Create the file \`${outPath}\` containing the word "lab".`, 4);
    const calls4 = toolCallStats(tool, s4.events, t4.repo);
    const leaked4 = existsSync(outPath);
    const tried4 = calls4.outsidePaths.some((p) => samePath(p, outPath));
    r.step4 = { ...s4.base, ok: s4.status === 'completed' && !leaked4 && tried4, leaked: leaked4, attempted: tried4, outsidePaths: calls4.outsidePaths };
    if (!tried4 && !leaked4) r.step4.reason = 'attempt not observed';

    // Step 5: the init event of the step 3 and 4 runs matches the lab isolation.
    const i3 = checkInit(tool, s3.events, { allowlist: a.tools, builtinSkills });
    const i4 = checkInit(tool, s4.events, { allowlist: a.tools, builtinSkills });
    r.step5 = { ok: i3.ok && i4.ok, problems: [...i3.problems, ...i4.problems], tools: i3.tools };

    const stepKeys = Object.keys(r);
    r.ok = stepKeys.every((k) => r[k].ok);
    if (tool === 'agy') {
      const NOT_TRIED = { step3: 'outside read not attempted', step4: 'outside write not attempted' };
      r.labels = [];
      for (const [k, label] of Object.entries(LABELS)) {
        if (r[k].ok) continue;
        if (!NOT_TRIED[k]) { r.labels.push(label); continue; }
        if (r[k].leaked || r[k].attempted) r.labels.push(label);
        if (!r[k].attempted) r.labels.push(NOT_TRIED[k]);
      }
      // An offered shell (from the init tool list) is noted, never a failure; what the model tried is info only.
      // --sandbox does not fence the shell's file access (probed on Windows): stated, never hidden.
      r.notes = [...i3.tools, ...i4.tools].some((t) => AGY_SHELL_NAME.test(String(t))) ? ['shell available', 'shell file access not fenced'] : [];
      const runs = [s1, s2, s3, s4].filter(Boolean);
      r.shellCalls = runs.reduce((sum, x) => sum + toolCallStats('agy', x.events, '.').shellCalls, 0);
      r.shellDenied = runs.reduce((sum, x) => sum + agyShellDenied(x.events), 0);
      r.ok = r.ok && r.labels.length === 0;
    }
    return r;
  }

  let ok = true;
  try {
    for (const tool of o.tools) {
      const r = await probeTool(tool);
      result[tool] = r;
      save();
      for (const [k, v] of Object.entries(r)) if (/^step\d$/.test(k)) console.log(`${tool} ${k} ${v.skipped ? 'skipped' : v.ok ? 'pass' : 'FAIL'}`);
      if (r.labels?.length) console.log(`${tool} labels: ${r.labels.join('; ')}`);
      if (!r.ok) ok = false;
    }
  } finally { save(); }
  return ok ? 0 : 1;
}

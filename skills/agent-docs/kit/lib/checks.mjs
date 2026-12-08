// The checks K1-K10 and S1. `runChecks` is pure apart from reads: the caller supplies the tracked
// paths and a reader, so the same code checks the working tree, the index and a skill install.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { posix } from 'node:path';
import { normalizeEol, sections, frontmatter } from './text.mjs';
import { budgetFindings } from './budget.mjs';
import { lawLines, emptyLawSections } from './laws.mjs';
import { referenceFindings, markdownLinks, linkPath } from './refs.mjs';
import { directoryRules, isVendored, adapterName } from './discover.mjs';
import { planSync } from './sync.mjs';
import { detectHusky, ownedView, excludePatterns, parseJsonFile, isGenerated, CI_WORKFLOW } from './ownership.mjs';
import { BEGIN, END } from './generate.mjs';
import { indexModes, ignoredPaths } from './git.mjs';
import { shippedFiles } from './manifest.mjs';
import { readText } from './fsio.mjs';

const KIT = '.agents/kit';
const CONFIG = `${KIT}/config.json`;
const SKILL_DIRS = ['.claude/skills/agent-docs/', '.agents/skills/agent-docs/'];
const SOURCE_LIMIT = 1 << 20;
const f = (id, level, message, fix) => ({ id, level, message, fix });

/** The hub without its managed block: the block is kit-owned, so reference and law checks skip it. */
export function withoutBlock(text) {
  const a = text.indexOf(BEGIN);
  const b = text.indexOf(END);
  return a === -1 || b < a ? text : text.slice(0, a) + text.slice(b + END.length);
}

/** `name` as a whole word in any tracked non-markdown source file outside `docs/`; texts load once, lazily. */
function sourceLookup({ tracked, read, readMany }) {
  let texts = null;
  return (id) => {
    const paths = tracked.filter((p) => !p.endsWith('.md') && !p.startsWith('docs/'));
    // `readMany` (the staged view) reads them all in one batch. A file over 3x the limit is already over
    // it in characters (UTF-8 takes at most 3 bytes per UTF-16 unit), so it is skipped unread.
    texts ??= (readMany ? readMany(paths, { maxBytes: 3 * SOURCE_LIMIT }) : paths.map((p) => read(p)))
      .map((t) => t ?? '').filter((t) => t.length < SOURCE_LIMIT && !t.includes('\0'));
    const re = new RegExp(`(?<![\\w$])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$])`);
    return texts.some((t) => re.test(t));
  };
}

const codePoints = (s) => [...s].length;
const clip = (s) => (codePoints(s) > 60 ? `${[...s].slice(0, 57).join('')}...` : s);

function k3(ctx, plan, modes, husky) {
  const { config, read } = ctx;
  const out = [];
  for (const { rel, text } of plan.writes) {
    if (ownedView(rel, text, config, { husky }) !== ownedView(rel, read(rel) ?? '', config, { husky })) {
      out.push(f('K3', 'error', `${rel}: the kit-owned part differs from what \`sync\` generates`,
        'run `node .agents/kit/agent-docs.mjs check --fix`, or edit outside the marked part'));
    }
  }
  for (const rel of plan.deletes) {
    out.push(rel === CI_WORKFLOW
      ? f('K3', 'error', `${rel}: generated, but \`ci\` is not "github" in config.json`,
        'run `node .agents/kit/agent-docs.mjs sync` to delete it, or set `ci` back to "github"')
      : f('K3', 'error', `${rel}: a generated file with no source (its directory has no AGENTS.md)`,
        'run `node .agents/kit/agent-docs.mjs check --fix` to delete it'));
  }
  for (const { rel, mode } of plan.modes) {
    const cur = modes.get(rel);
    out.push(f('K3', 'error', `${rel}: index mode is ${cur}; it must be ${mode}`,
      'run `node .agents/kit/agent-docs.mjs check --fix`'));
  }
  return out;
}

function k4(ctx) {
  const { config, read } = ctx;
  if (!config.tools.includes('claude-code')) return [];
  const have = parseJsonFile('.claude/settings.json', read('.claude/settings.json')).claudeMdExcludes;
  return excludePatterns(config).filter((p) => !Array.isArray(have) || !have.includes(p))
    .map((p) => f('K4', 'error', `.claude/settings.json: claudeMdExcludes lacks \`${p}\``,
      'run `node .agents/kit/agent-docs.mjs check --fix`'));
}

function k5(ctx, hub, dirFiles, codeText) {
  const { tracked, read } = ctx;
  const files = {};
  if (hub !== null) files['AGENTS.md'] = withoutBlock(hub);
  for (const [rel, text] of Object.entries(dirFiles)) files[rel] = text;
  for (const rel of tracked) {
    if (!/^docs\/(architecture|agents)\/[^/]+\.md$/.test(rel)) continue;
    const text = read(rel);
    if (text !== null && !isGenerated(text)) files[rel] = text;
  }
  return referenceFindings({ files, tracked, codeText, config: ctx.config });
}

function k6(ctx, hub, dirFiles) {
  const { config } = ctx;
  const out = [];
  // 2.3.1: with no sections named, K6 and the commit-msg hook see no hub law line, so say so.
  if (!config.lawSections.some((s) => s.trim() !== '')) {
    out.push(f('K6', 'warn', 'lawSections is empty, so no rule in AGENTS.md is checked for length and links or protected by the commit-msg hook',
      'set `lawSections` in `.agents/kit/config.json` to the headings of the hub\'s rule sections'));
  }
  for (const name of emptyLawSections({ hubText: withoutBlock(hub ?? ''), config })) {
    out.push(f('K6', 'warn', `the "${name}" section of AGENTS.md has no top-level "- " bullets, so none of its rules are checked or protected`,
      'write each rule as a top-level `- ` bullet (not `*` or `+`)'));
  }
  for (const law of lawLines({ hubText: withoutBlock(hub ?? ''), dirFiles, config })) {
    const n = codePoints(law);
    if (n > config.lawLineMaxChars) {
      out.push(f('K6', 'error', `law line is ${n} characters; the limit is ${config.lawLineMaxChars}: "${clip(law)}"`,
        'shorten it to one sentence plus a link, and move the detail into a doc'));
    }
    if (!markdownLinks(law).some(({ target }) => /\.md$/i.test(target.split('#')[0].split('?')[0]))) {
      out.push(f('K6', 'error', `law line has no link to a .md doc: "${clip(law)}"`, 'add a link to the doc that explains the rule'));
    }
  }
  return out;
}

function k7(ctx, dirFiles) {
  const { tracked, read } = ctx;
  const paths = ['AGENTS.md', ...Object.keys(dirFiles),
    ...tracked.filter((p) => /^\.(claude|agents)\/rules\/[^/]+\.md$/.test(p))];
  const out = [];
  for (const rel of new Set(paths)) {
    const lines = normalizeEol(read(rel) ?? '').split('\n');
    const at = lines.findIndex((l) => l.startsWith('Canary '));
    if (at !== -1) out.push(f('K7', 'error', `${rel}:${at + 1}: a line starts with "Canary "`, 'remove the canary line; it is a test marker, not a rule'));
  }
  return out;
}

function k8(ctx, hub) {
  const { tracked, read } = ctx;
  const heads = sections(normalizeEol(hub ?? ''));
  const linked = new Set();
  let level = null;
  for (const s of heads) {
    if (level !== null && s.level <= level) level = null;
    if (level === null && /^(\d+(\.\d+)*\.?\s+)?domains index/i.test(s.heading.trim())) level = s.level;
    if (level === null) continue;
    for (const { target } of markdownLinks(s.body)) {
      const p = linkPath('AGENTS.md', target);
      if (p !== null) linked.add(p);
    }
  }
  const out = [];
  for (const rel of tracked.filter((p) => /^docs\/architecture\/[^/]+\.md$/.test(p) && posix.basename(p) !== 'README.md')) {
    if (!linked.has(rel)) {
      out.push(f('K8', 'error', `${rel} is not linked from the Domains index in AGENTS.md`, 'add a row to the Domains index that links it'));
    }
    const covers = frontmatter(read(rel) ?? '').data?.covers;
    if (covers === undefined || (Array.isArray(covers) && covers.length === 0) || covers === '') {
      out.push(f('K8', 'warn', `${rel} has no \`covers:\` frontmatter`, 'list the source paths the doc describes under `covers:`'));
    }
  }
  return out;
}

const sha = (text) => createHash('sha256').update(normalizeEol(text)).digest('hex');
const VERSION_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?$/;

function k9(ctx, skillKitDir) {
  const { read, config } = ctx;
  const version = (read(`${KIT}/VERSION`) ?? config.kitVersion).trim();
  // The version names a file in the skill, so it is validated before it is used to build a path.
  if (!VERSION_RE.test(version)) {
    return [f('K9', 'error', `invalid kit version "${version}"`, 'restore .agents/kit/VERSION from the kit release')];
  }
  let manifest;
  let source;
  let fix;
  if (skillKitDir) {
    manifest = readText(skillKitDir, `manifests/${version}`);
    source = `release ${version}`;
    fix = 'review the kit files as code, or rerun the skill\'s upgrade';
    if (manifest === null) return [f('K9', 'error', `unknown kit release ${version}: the skill has no manifest for it`, 'rerun the skill\'s upgrade to a release it knows')];
  } else {
    manifest = read(`${KIT}/MANIFEST`);
    source = `${KIT}/MANIFEST`;
    fix = 'restore the files, or if the edit is deliberate update MANIFEST in the same commit';
    if (manifest === null) return [f('K9', 'error', `${KIT}/MANIFEST is missing`, 'rerun the skill\'s upgrade to restore it')];
  }
  const bad = [];
  let entries = 0;
  for (const line of normalizeEol(manifest).split('\n')) {
    const m = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
    if (!m) continue;
    entries++;
    const text = read(`${KIT}/${m[2]}`);
    if (text === null || sha(text) !== m[1]) bad.push(m[2]);
  }
  if (entries === 0) return [f('K9', 'error', `${source} has no entries`, fix)];
  return bad.length ? [f('K9', 'error', `kit files differ from ${source}: ${bad.join(', ')}`, fix)] : [];
}

function s1(ctx, skillKitDir, dirs) {
  const { root, config } = ctx;
  if (!existsSync(skillKitDir)) {
    return [f('S1', 'error', `skill kit dir not found: ${skillKitDir}`, 'pass --skill the skill\'s kit directory')];
  }
  const claude =config.tools.includes('claude-code');
  const paths = [...shippedFiles(skillKitDir).map((p) => `${KIT}/${p}`), `${KIT}/MANIFEST`, CONFIG,
    'docs/agents/maintaining-agent-docs.md'];
  if (config.tools.includes('agy')) paths.push('.agents/hooks.json');
  if (claude) paths.push('.claude/settings.json', ...dirs.map((d) => `.claude/rules/${adapterName(d)}.md`));
  const hookDir = detectHusky(root) ? '.husky' : '.githooks';
  paths.push(...['pre-commit', ...(config.profile === 'full' ? ['commit-msg', 'pre-push'] : [])].map((n) => `${hookDir}/${n}`));
  return ignoredPaths(root, paths).map((p) => f('S1', 'error', `${p} is git-ignored, so the kit would not be committed`,
    'remove the matching rule from .gitignore or .git/info/exclude'));
}

/**
 * Run the checks. ctx = {root, config, tracked, read, readMany?}; `profile` 'lite' runs K1-K4, K7, K9, K10.
 * `skillKitDir` switches K9 to the skill's manifest for the repo's kit VERSION and adds S1.
 */
export function runChecks(ctx, { profile, skillKitDir } = {}) {
  const { root, config, tracked, read } = ctx;
  const full = (profile ?? config.profile) !== 'lite';
  const husky = detectHusky(root);
  const hub = read('AGENTS.md');
  const dirs = directoryRules(tracked, config);
  const dirFiles = Object.fromEntries(dirs.map((d) => [`${d}/AGENTS.md`, read(`${d}/AGENTS.md`) ?? '']));
  const out = [];

  if (hub !== null) {
    const dirChains = dirs.map((dir) => ({
      dir,
      texts: dirs.filter((d) => dir === d || dir.startsWith(`${d}/`)).map((d) => dirFiles[`${d}/AGENTS.md`]),
    }));
    out.push(...budgetFindings({ hubText: hub, readRel: read, dirChains, config }));
  }
  for (const rel of tracked) {
    const name = posix.basename(rel);
    if ((name === 'CLAUDE.md' && !isVendored(rel, config)) || name === 'CLAUDE.local.md') {
      out.push(f('K2', 'error', `${rel} exists; it stops Claude loading AGENTS.md`,
        'move its content into AGENTS.md (Claude-only notes go in .claude/rules/claude.md) and delete it'));
    }
  }
  const files = tracked.filter((p) => p.startsWith('.githooks/'));
  const modes = indexModes(root, files);
  out.push(...k3(ctx, planSync({ root, config, files: tracked, read, modes }), modes, husky));
  out.push(...k4(ctx));
  if (full) {
    out.push(...k5(ctx, hub, dirFiles, sourceLookup(ctx)));
    out.push(...k6(ctx, hub, dirFiles));
  }
  out.push(...k7(ctx, dirFiles));
  if (full) out.push(...k8(ctx, hub));
  out.push(...k9(ctx, skillKitDir));
  const skill = tracked.find((p) => SKILL_DIRS.some((d) => p.startsWith(d)));
  if (skill) {
    out.push(f('K10', 'error', `${skill} is tracked: the skill must not be vendored into the repo`,
      'remove the directory from git and install the skill outside the repo'));
  }
  if (skillKitDir) out.push(...s1(ctx, skillKitDir, dirs));
  return out;
}

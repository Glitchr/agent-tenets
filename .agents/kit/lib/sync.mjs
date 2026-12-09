// sync: plan and apply the kit-owned parts of a repo. planSync is pure given its inputs; applySync writes.
// sync never touches the git index: planned modes are applied by `check --fix`.
import { normalizeEol } from './text.mjs';
import { writeText, remove } from './fsio.mjs';
import { SyncError } from './errors.mjs';
import { directoryRules, adapterName, adapterCollisions } from './discover.mjs';
import {
  adapterFile, applyManagedBlock, docsRulesBlock, gitHookLines, maintainingDoc, ciWorkflow,
} from './generate.mjs';
import {
  detectHusky, ownedPart, isOwnedGroup, excludePatterns, parseJsonFile, isGenerated, isGeneratedYaml,
  MARK, GITATTRIBUTES_RULE, OWNED_GROUP_PREFIX, CI_WORKFLOW,
} from './ownership.mjs';

const MAINTAINING = 'docs/agents/maintaining-agent-docs.md';
const CLAUDE_KIT = 'node "${CLAUDE_PROJECT_DIR}/.agents/kit/';
const GUARD_GROUP = {
  matcher: 'Write|Edit|Bash|PowerShell',
  hooks: [{ type: 'command', command: `${CLAUDE_KIT}guard.mjs"`, timeout: 10 }],
};
const START_GROUP = { hooks: [{ type: 'command', command: `${CLAUDE_KIT}agent-docs.mjs" version-notice`, timeout: 10 }] };
const SCRIPT_HEAD = '#!/bin/sh\nset -e\n';

/** Replace the first element `owned` matches with `planned`, drop later matches, append when none matched. */
function mergeOwned(list, owned, planned) {
  const out = [];
  let done = false;
  for (const item of list) {
    if (!owned(item)) { out.push(item); continue; }
    if (!done) { out.push(...planned); done = true; }
  }
  if (!done) out.push(...planned);
  return out;
}

function hooksJsonText(cur, dirs, agy) {
  const obj = parseJsonFile('.agents/hooks.json', cur);
  if (!agy) {
    for (const k of Object.keys(obj)) if (k.startsWith(OWNED_GROUP_PREFIX)) delete obj[k];
    return JSON.stringify(obj, null, 2) + '\n';
  }
  const planned = {
    'agent-docs-guard': { PreToolUse: [{ matcher: 'write_file|edit_file|run_command',
      hooks: [{ type: 'command', command: 'node kit/guard.mjs', timeout: 10 }] }] },
  };
  if (dirs.length) {
    planned['agent-docs-nested'] = { PreToolUse: [{ matcher: 'read_file|write_file|edit_file',
      hooks: [{ type: 'command', command: `node kit/nested-agents.mjs ${dirs.join(' ')}`, timeout: 10 }] }] };
  }
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (!k.startsWith(OWNED_GROUP_PREFIX)) out[k] = v;
    else if (k in planned) out[k] = planned[k];
  }
  for (const [k, v] of Object.entries(planned)) if (!(k in out)) out[k] = v;
  return JSON.stringify(out, null, 2) + '\n';
}

/** Drop the kit's entries from parsed settings, deleting containers that end up empty. */
function stripSettings(s, config) {
  const expected = new Set(excludePatterns(config));
  if (Array.isArray(s.claudeMdExcludes)) {
    s.claudeMdExcludes = s.claudeMdExcludes.filter((e) => !expected.has(e));
    if (s.claudeMdExcludes.length === 0) delete s.claudeMdExcludes;
  }
  if (s.hooks && typeof s.hooks === 'object' && !Array.isArray(s.hooks)) {
    for (const [event, groups] of Object.entries(s.hooks)) {
      if (!Array.isArray(groups)) continue;
      s.hooks[event] = groups.filter((g) => !isOwnedGroup(g));
      if (s.hooks[event].length === 0 && groups.length > 0) delete s.hooks[event];
    }
    if (Object.keys(s.hooks).length === 0) delete s.hooks;
  }
}

function settingsText(cur, config, claude) {
  const s = parseJsonFile('.claude/settings.json', cur);
  if (!claude) {
    stripSettings(s, config);
    return JSON.stringify(s, null, 2) + '\n';
  }
  const expected = excludePatterns(config);
  s.claudeMdExcludes = mergeOwned(Array.isArray(s.claudeMdExcludes) ? s.claudeMdExcludes : [],
    (e) => expected.includes(e), expected);
  const hooks = s.hooks && typeof s.hooks === 'object' && !Array.isArray(s.hooks) ? s.hooks : {};
  for (const [event, group] of [['PreToolUse', GUARD_GROUP], ['SessionStart', START_GROUP]]) {
    hooks[event] = mergeOwned(Array.isArray(hooks[event]) ? hooks[event] : [], isOwnedGroup, [group]);
  }
  s.hooks = hooks;
  return JSON.stringify(s, null, 2) + '\n';
}

/** `cur` with its marked lines replaced by `line` (or appended); `line === null` removes them. */
function hookText(cur, line) {
  if (cur === null) return line === null ? null : `${SCRIPT_HEAD}${line}\n`;
  const lines = normalizeEol(cur).split('\n');
  const hadFinalNewline = lines[lines.length - 1] === '';
  if (hadFinalNewline) lines.pop();
  const out = [];
  let placed = false;
  for (const l of lines) {
    if (!l.trimEnd().endsWith(MARK)) { out.push(l); continue; }
    if (line !== null && !placed) { out.push(line); placed = true; }
  }
  if (line !== null && !placed) out.push(line);
  return out.join('\n') + '\n';
}

function gitattributesText(cur, withRule) {
  const lines = normalizeEol(cur ?? '').split('\n');
  const stripped = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].trimEnd() === MARK && lines[i + 1]?.trimEnd() === GITATTRIBUTES_RULE) { i++; continue; }
    stripped.push(lines[i]);
  }
  const base = withRule ? normalizeEol(cur ?? '') : stripped.join('\n');
  if (!withRule) return base;
  if (ownedPart('.gitattributes', base, null) !== '') return base;
  return (base === '' || base.endsWith('\n') ? base : base + '\n') + `${MARK}\n${GITATTRIBUTES_RULE}\n`;
}

/**
 * Plan every kit-owned write. `files`/`read` describe one tree (working or index); `modes` is indexModes.
 * Returns {writes, deletes, modes}; a write is planned only when the owned part differs.
 */
export function planSync({ root, config, files, read, modes }) {
  const husky = detectHusky(root);
  const claude = config.tools.includes('claude-code');
  const agy = config.tools.includes('agy');
  const writes = [];
  const deletes = [];
  const modePlan = [];
  const consider = (rel, planned) => {
    const cur = read(rel);
    if (planned === null) return;
    if (cur === null ? ownedPart(rel, planned, config) !== '' : ownedPart(rel, cur, config) !== ownedPart(rel, planned, config)) {
      writes.push({ rel, text: planned });
    }
  };

  const dirs = directoryRules(files, config);
  const clash = adapterCollisions(dirs)[0];
  if (clash) {
    throw new SyncError(`directories ${clash[0]} and ${clash[1]} flatten to the same adapter name; add one to \`vendored\` in config.json or rename it, then rerun \`sync\``);
  }
  const wanted = new Set();
  for (const dir of claude ? dirs : []) {
    const rel = `.claude/rules/${adapterName(dir)}.md`;
    wanted.add(rel);
    const cur = read(rel);
    if (cur !== null && !isGenerated(cur)) throw new SyncError(`rename ${rel}, then rerun \`sync\``);
    consider(rel, adapterFile(dir));
  }
  for (const rel of files) {
    if (!/^\.claude\/rules\/[^/]+\.md$/.test(rel) || wanted.has(rel)) continue;
    const cur = read(rel);
    if (cur !== null && isGenerated(cur)) deletes.push(rel);
  }

  const docCur = read(MAINTAINING);
  if (docCur !== null && !isGenerated(docCur)) throw new SyncError(`rename ${MAINTAINING}, then rerun \`sync\``);
  consider(MAINTAINING, maintainingDoc({ version: config.kitVersion, profile: config.profile, ci: config.ci, trailer: config.rulesChangedTrailer }));

  // the opt-in CI workflow (2.1.0): written whole for ci "github", deleted when generated and ci is off
  const ciCur = read(CI_WORKFLOW);
  if (config.ci === 'github') {
    if (ciCur !== null && !isGeneratedYaml(ciCur)) throw new SyncError(`rename ${CI_WORKFLOW}, then rerun \`sync\``);
    consider(CI_WORKFLOW, ciWorkflow());
  } else if (ciCur !== null && isGeneratedYaml(ciCur)) {
    deletes.push(CI_WORKFLOW);
  }

  const hub = read('AGENTS.md');
  if (hub !== null) {
    consider('AGENTS.md', applyManagedBlock(normalizeEol(hub), docsRulesBlock({ profile: config.profile, githooks: !husky })));
  }
  // A tool that is not configured has an empty owned part: its entries are removed, no file is created.
  const hooksCur = read('.agents/hooks.json');
  if (agy || hooksCur !== null) consider('.agents/hooks.json', hooksJsonText(hooksCur, dirs, agy));
  const settingsCur = read('.claude/settings.json');
  if (claude || settingsCur !== null) consider('.claude/settings.json', settingsText(settingsCur, config, claude));

  const hookDir = husky ? '.husky' : '.githooks';
  const lines = gitHookLines(config.profile, config.ci);
  const plannedHooks = new Map();
  for (const [name, line] of Object.entries(lines)) plannedHooks.set(`${hookDir}/${name}`, hookText(read(`${hookDir}/${name}`), line));
  for (const rel of files) {
    if (plannedHooks.has(rel) || !/^\.(husky|githooks)\/[^/]+$/.test(rel)) continue;
    if (rel.startsWith(`${hookDir}/`) || husky) plannedHooks.set(rel, hookText(read(rel), null));
  }
  for (const [rel, text] of plannedHooks) {
    consider(rel, text);
    const final = text ?? read(rel);
    const owns = final !== null && ownedPart(rel, final, config) !== '';
    if (!husky && rel.startsWith('.githooks/') && owns && modes.has(rel) && modes.get(rel) !== '100755') {
      modePlan.push({ rel, mode: '100755' });
    }
  }
  const attrCur = read('.gitattributes');
  if (!husky || attrCur !== null) consider('.gitattributes', gitattributesText(attrCur, !husky));

  return { writes, deletes, modes: modePlan };
}

/** Write the plan to disk; `.githooks/*` files get mode 0755. Returns the changed paths. */
export function applySync(root, plan) {
  const changed = [];
  for (const { rel, text } of plan.writes) {
    writeText(root, rel, text, rel.startsWith('.githooks/') ? { mode: 0o755 } : {});
    changed.push(rel);
  }
  for (const rel of plan.deletes) { remove(root, rel); changed.push(rel); }
  return changed;
}

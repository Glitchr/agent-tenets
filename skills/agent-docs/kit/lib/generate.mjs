// Generated text: directory adapters, the hub's managed block, the maintaining doc and git hook lines. Pure.
import { readFileSync } from 'node:fs';
import { SyncError } from './errors.mjs';

export const BEGIN = '<!-- agent-docs:begin -->';
export const END = '<!-- agent-docs:end -->';
export const GENERATED = '<!-- agent-docs:generated -->';

export const CI_MARKER = '# agent-docs:generated';

const DOC_TEMPLATE = new URL('../templates/maintaining-agent-docs.md', import.meta.url);
const CI_TEMPLATE = new URL('../templates/ci-github.yml', import.meta.url);

/** `.claude/rules/<name>.md` content: path-scoped import of the directory's AGENTS.md. */
export function adapterFile(dir) {
  return `---\npaths:\n  - "${dir}/**"\n---\n${GENERATED}\n@../../${dir}/AGENTS.md\n`;
}

/** The hub's "Docs rules" block, markers included, ending with a newline. */
export function docsRulesBlock({ profile, githooks }) {
  const where = profile === 'lite'
    ? 'how something works goes in this file or the existing docs it links'
    : 'how something works goes in a spoke';
  const body = [
    `- Repo-wide must-follow rules go in this file as one sentence plus a link; ${where}; a rule for one directory goes in that directory's \`AGENTS.md\`.`,
    '- Never create `CLAUDE.md` or `CLAUDE.local.md`: either one stops Claude loading this file. Claude-only notes go in `.claude/rules/claude.md`. Launch Claude at the repo root: from a subdirectory it runs none of the repo\'s hooks.',
    '- Review any change to `.agents/` or `.claude/` as code. Agents never bypass the git hooks (`--no-verify`, `HUSKY=0`); a bypass is run by the owner in their own terminal.',
    '- Docs checks run at commit; how to maintain these docs: `docs/agents/maintaining-agent-docs.md`.',
  ];
  if (githooks) body.push('- Run `git config core.hooksPath .githooks` once per clone.');
  return [BEGIN, ...body, END].join('\n') + '\n';
}

const count = (text, marker) => text.split(marker).length - 1;

/** Replace the block between the markers, or append it when the hub has none. */
export function applyManagedBlock(hubText, block) {
  const begins = count(hubText, BEGIN);
  const ends = count(hubText, END);
  const fail = () => new SyncError('fix the agent-docs markers in AGENTS.md');
  if (begins === 0 && ends === 0) {
    const base = hubText.endsWith('\n') ? hubText : hubText + '\n';
    return base + '\n' + block;
  }
  if (begins !== 1 || ends !== 1) throw fail();
  const start = hubText.indexOf(BEGIN);
  const stop = hubText.indexOf(END);
  if (stop < start) throw fail();
  return hubText.slice(0, start) + block.replace(/\n$/, '') + hubText.slice(stop + END.length);
}

/** `.github/workflows/agent-docs.yml` for `ci: "github"`, marker first. */
export function ciWorkflow() {
  return readFileSync(CI_TEMPLATE, 'utf8').replace(/\r\n?/g, '\n');
}

/**
 * Render `templates/maintaining-agent-docs.md`. Sections do not nest: `{{#full}}`/`{{#lite}}` are kept
 * for that profile only, `{{#ci}}` only when `ci` is "github" and `{{#noci}}` only when it isn't, and
 * `{{#trailer}}` only with `full` and `rulesChangedTrailer` "required".
 */
export function maintainingDoc({ version, profile, ci = 'none', trailer = 'required' }) {
  let t = readFileSync(DOC_TEMPLATE, 'utf8').replace(/\r\n?/g, '\n');
  // `trailer` goes first: it sits between two `full` sections, and stripping it after them would let its
  // closing tag eat the newline the last `{{/full}}` left, joining the next heading to the text above.
  const keep = {
    trailer: profile === 'full' && trailer === 'required',
    full: profile === 'full', lite: profile === 'lite', ci: ci === 'github', noci: ci !== 'github',
  };
  for (const [name, on] of Object.entries(keep)) {
    const section = new RegExp(`\\{\\{#${name}\\}\\}\\n?([\\s\\S]*?)\\{\\{/${name}\\}\\}\\n?`, 'g');
    t = t.replace(section, on ? '$1' : '');
  }
  return t.replaceAll('{{VERSION}}', version).replaceAll('{{PROFILE}}', profile);
}

const KIT = '.agents/kit/agent-docs.mjs';
const NODE_MISSING = {
  github: 'echo "agent-docs: node is not on PATH, so this hook\'s checks did not run; the agent-docs CI workflow re-runs them on the pull request" >&2',
  none: 'echo "agent-docs: node is not on PATH; install Node 22+ or run git from a shell where node is on PATH" >&2; exit 1',
};
const wrap = (cmd, ci) =>
  `if [ -f ${KIT} ]; then if command -v node >/dev/null 2>&1; then node ${KIT} ${cmd} --hook || exit $?; ` +
  `else ${ci === 'github' ? NODE_MISSING.github : NODE_MISSING.none}; fi; ` +
  `elif git cat-file -e HEAD:${KIT} 2>/dev/null; then echo "agent-docs: .agents/kit is missing; restore it or ask the owner" >&2; exit 1; fi # agent-docs`;

/** One marked line per git hook the profile uses. */
export function gitHookLines(profile, ci = 'none') {
  const lines = { 'pre-commit': wrap('check --staged --fix', ci) };
  if (profile === 'full') {
    lines['commit-msg'] = wrap('commit-msg "$1"', ci);
    lines['pre-push'] = wrap('stale', ci);
  }
  return lines;
}

/** Command lines for the agent CLIs, and the classifier that turns a finished run into a trial status. */
import { cliVersion } from './transcript.mjs';

const CLAUDE_TOOLS = ['Read', 'Edit', 'Write', 'Glob', 'Grep'];

// From canary-lab.sh `ran_ok`. Applied to stderr only: never to the transcript or the result text.
const ERRORED_STDERR = /unauthori[sz]ed|not logged in|please run \/login|invalid api key|quota|rate limit|credit balance|authentication/i;

/** Claude settings that fence reads and writes to the working directory. */
export function claudeFlagsJson() {
  return JSON.stringify({ permissions: { blockReadsOutsideWorkingDirectories: true, blockWritesOutsideWorkingDirectories: true } });
}

// `--sandbox` restricts terminal commands only; this setting is what denies reads outside the working dir.
// `command(*)` lets headless agy run shell commands (without it a command needing approval is denied
// and ends the turn before any edit); file tools stay inside the workspace through
// allowNonWorkspaceAccess:false. The shell's own file access is not fenced on Windows even with
// --sandbox, so toolCallStats audits absolute paths in shell command lines.
const AGY_SETTINGS = JSON.stringify({ allowNonWorkspaceAccess: false, permissions: { allow: ['command(*)'] } });

/**
 * The env/args that keep agy off the owner's personal rules (`~/.gemini/GEMINI.md` is loaded from the
 * home dir): point USERPROFILE and HOME at `agyHome`. Provisional: the redirect isolates config, but
 * agy then needs a one-time login inside `agyHome` (see scripts/docs-lab/README.md). `--settings` has
 * no key that turns the user rules off, so no args are added. null when no home is given.
 */
export function agyIsolationFor(agyHome) {
  if (!agyHome) return null;
  return { env: { USERPROFILE: agyHome, HOME: agyHome }, args: [] };
}

/**
 * Build `{ file, args, env, promptVia }` for one agent. Claude reads the prompt from stdin; agy's `-p`
 * takes it as its argument, so `-p` is the last arg and `runAgent` appends the prompt after it. `agentCmd` swaps the real CLI for a script run through
 * node (the test fake); the env stays the same.
 */
export function agentCommand(tool, { model, effort, tools = CLAUDE_TOOLS, flagsFile, claudeConfig, agyIsolation = null, noClaudeaiMcp = false, agentCmd } = {}) {
  let file; let args; let env; let promptVia = 'stdin';
  if (tool === 'claude') {
    file = 'claude';
    args = ['-p', '--setting-sources', 'project,local', '--strict-mcp-config', '--settings', flagsFile, '--tools', tools.join(','),
      '--permission-mode', 'acceptEdits', '--output-format', 'stream-json', '--verbose', '--no-session-persistence'];
    if (model) args.push('--model', model);
    if (effort) args.push('--effort', effort);
    env = {};
    if (claudeConfig) env.CLAUDE_CONFIG_DIR = claudeConfig;
    if (noClaudeaiMcp) env.ENABLE_CLAUDEAI_MCP_SERVERS = 'false';
  } else if (tool === 'agy') {
    file = 'agy';
    promptVia = 'arg';
    args = ['--mode', 'accept-edits', '--sandbox', '--output-format', 'stream-json', '--settings', AGY_SETTINGS];
    if (model) args.push('--model', model);
    args.push(...(agyIsolation?.args ?? []), '-p');
    env = { ...(agyIsolation?.env ?? {}) };
  } else {
    throw new Error(`unknown agent tool: ${tool}`);
  }
  if (agentCmd) return { file: process.execPath, args: [agentCmd, tool], env, promptVia };
  return { file, args, env, promptVia };
}

/**
 * The last `type:"result"` event in a stream-json transcript (earlier tool results may carry their
 * own `is_error`, so only the last result counts). Non-JSON lines are skipped.
 * agy ends with `{"event":"result","result":{status,response,error?,finished_reason?}}`: it has no
 * `type`/`subtype`/`is_error`. It errored when status is not SUCCESS, an `error` string is present or
 * finished_reason is "error"; a denied tool call (`denied_actions`) is not a failed run.
 */
export function finalResult(tool, stdout) {
  if (tool === 'agy') return agyFinalResult(stdout);
  let last = null;
  for (const line of String(stdout).split(/\r?\n/)) {
    if (!line.trim().startsWith('{')) continue;
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev && ev.type === 'result') last = ev;
  }
  if (!last) return { found: false, isError: false, text: '' };
  return { found: true, isError: last.is_error === true || last.subtype !== 'success', text: typeof last.result === 'string' ? last.result : '' };
}

function agyFinalResult(stdout) {
  let last = null;
  for (const line of String(stdout).split(/\r?\n/)) {
    if (!line.trim().startsWith('{')) continue;
    let ev;
    try { ev = JSON.parse(line); } catch { continue; }
    if (ev && ev.event === 'result' && ev.result && typeof ev.result === 'object') last = ev.result;
  }
  if (!last) return { found: false, isError: false, text: '' };
  const isError = last.status !== 'SUCCESS' || last.finished_reason === 'error' || (typeof last.error === 'string' && last.error !== '');
  return { found: true, isError, text: typeof last.response === 'string' ? last.response : '' };
}

/** 'errored' on timeout, non-zero exit, no final result, an error result, or an error pattern in stderr. */
export function trialStatus(tool, r) {
  if (r.timedOut || r.code !== 0) return 'errored';
  const fin = finalResult(tool, r.stdout);
  if (!fin.found || fin.isError) return 'errored';
  return ERRORED_STDERR.test(r.stderr ?? '') ? 'errored' : 'completed';
}

/**
 * Refuse a run that would use the owner's own profile: claude needs `--claude-config` and agy `--agy-home`,
 * unless `--agent-cmd` swaps in the test fake. Shared by smoke and baseline; call before creating anything.
 */
export function requireIsolation(o) {
  if (o.agentCmd) return;
  if (o.tools.includes('claude') && !o.claudeConfig) throw new Error('--claude-config is required to run claude (it must not use the default profile)');
  if (o.tools.includes('agy') && !o.agyHome) throw new Error('--agy-home is required to run agy (it must not use the default profile)');
}

/** The CLI version one tool reports in the lab env, or 'fake' under `--agent-cmd` (nothing real is spawned). */
export function toolCliVersion(tool, a, o) {
  if (o.agentCmd) return 'fake';
  const command = commandFromConfig(tool, a, o, undefined);
  return cliVersion(command.file, command.env);
}

/**
 * The command for one tool from its `tasks.json` entry `a` and the run options (`flagsFile`, `claudeConfig`,
 * `agyHome`, `noClaudeaiMcp`, `agentCmd`); shared by the baseline and smoke stages.
 */
export function commandFromConfig(tool, a, o, flagsFile) {
  return agentCommand(tool, { model: a.model, effort: a.effort, tools: a.tools, flagsFile, claudeConfig: o.claudeConfig,
    agyIsolation: agyIsolationFor(o.agyHome), noClaudeaiMcp: o.noClaudeaiMcp, agentCmd: o.agentCmd });
}

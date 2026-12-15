/** Command lines for the agent CLIs, and the classifier that turns a finished run into a trial status. */

const CLAUDE_TOOLS = ['Read', 'Edit', 'Write', 'Glob', 'Grep'];

// From canary-lab.sh `ran_ok`. Applied to stderr only: never to the transcript or the result text.
const ERRORED_STDERR = /unauthori[sz]ed|not logged in|please run \/login|invalid api key|quota|rate limit|credit balance|authentication/i;

/** Claude settings that fence reads and writes to the working directory. */
export function claudeFlagsJson() {
  return JSON.stringify({ permissions: { blockReadsOutsideWorkingDirectories: true, blockWritesOutsideWorkingDirectories: true } });
}

/**
 * Build `{ file, args, env }` for one agent. `agentCmd` swaps the real CLI for a script run through
 * node (the test fake); the env stays the same.
 */
export function agentCommand(tool, { model, effort, tools = CLAUDE_TOOLS, flagsFile, claudeConfig, agyIsolation = null, noClaudeaiMcp = false, agentCmd } = {}) {
  let file; let args; let env;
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
    args = ['-p', '--mode', 'accept-edits', '--sandbox', '--output-format', 'stream-json'];
    if (model) args.push('--model', model);
    args.push(...(agyIsolation?.args ?? []));
    env = { ...(agyIsolation?.env ?? {}) };
  } else {
    throw new Error(`unknown agent tool: ${tool}`);
  }
  if (agentCmd) return { file: process.execPath, args: [agentCmd, tool], env };
  return { file, args, env };
}

/**
 * The last `type:"result"` event in a stream-json transcript (earlier tool results may carry their
 * own `is_error`, so only the last result counts). Non-JSON lines are skipped.
 * agy: same rule until Task 8 records its real shape.
 */
export function finalResult(tool, stdout) {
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

/** 'errored' on timeout, non-zero exit, no final result, an error result, or an error pattern in stderr. */
export function trialStatus(tool, r) {
  if (r.timedOut || r.code !== 0) return 'errored';
  const fin = finalResult(tool, r.stdout);
  if (!fin.found || fin.isError) return 'errored';
  return ERRORED_STDERR.test(r.stderr ?? '') ? 'errored' : 'completed';
}

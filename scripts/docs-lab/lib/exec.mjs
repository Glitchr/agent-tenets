import { spawn } from 'node:child_process';
import { childEnv } from './proc.mjs';

/** Kill a child and, on Windows, everything it spawned. */
function killTree(child) {
  if (process.platform === 'win32' && child.pid) {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill());
  } else {
    child.kill('SIGKILL');
  }
}

/**
 * Run one agent: no shell, env `childEnv(command.env)`. The prompt is written to stdin and then closed,
 * or (`command.promptVia === 'arg'`, agy) appended as the last argument with stdin closed unwritten.
 * Resolves (never rejects) with the collected output; kills the process tree after `timeoutMs`.
 */
export function runAgent({ command, cwd, prompt, timeoutMs }) {
  return new Promise((resolve) => {
    const started = Date.now();
    let stdout = ''; let stderr = ''; let timedOut = false; let done = false;
    const viaArg = command.promptVia === 'arg';
    const child = spawn(command.file, viaArg ? [...command.args, prompt] : command.args, { cwd, env: childEnv(command.env), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const finish = (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer); clearTimeout(grace);
      resolve({ code, timedOut, stdout, stderr, durationMs: Date.now() - started });
    };
    let grace = null;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
      grace = setTimeout(() => finish(null), 5000); // a stuck pipe must not hang the lab
    }, timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (d) => { stdout += d; });
    child.stderr.setEncoding('utf8').on('data', (d) => { stderr += d; });
    child.stdin.on('error', () => {}); // the agent may exit before reading the prompt
    child.on('error', (e) => { stderr += `spawn failed: ${e.message}`; finish(null); });
    child.on('close', (code) => finish(code));
    if (viaArg) child.stdin.end(); else child.stdin.end(prompt);
  });
}

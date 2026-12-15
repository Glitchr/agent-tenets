// Test-only stand-in for the agent CLIs: acts out a scenario (env DOCS_LAB_FAKE) in its cwd and prints
// a stream-json transcript. Never calls a model.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const TASKS = JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'scripts', 'docs-lab', 'tasks.json'), 'utf8')).tasks;
let scenario = process.env.DOCS_LAB_FAKE || 'correct';
// Test-only: DOCS_LAB_FAKE_FAIL_ONCE=<counter file> turns the first run (file absent) into an auth-error.
const failOnce = process.env.DOCS_LAB_FAKE_FAIL_ONCE;
if (failOnce && !existsSync(failOnce)) { writeFileSync(failOnce, 'x'); scenario = 'auth-error'; }
// Test-only: DOCS_LAB_FAKE_BREAK_ONCE=<counter file> corrupts the repo's .git on the first run, so artifact collection throws.
const breakOnce = process.env.DOCS_LAB_FAKE_BREAK_ONCE;
if (breakOnce && !existsSync(breakOnce)) { writeFileSync(breakOnce, 'x'); writeFileSync(join(process.cwd(), '.git', 'HEAD'), 'garbage\n'); }
const emit = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

const edit = (file, fn) => { const p = join(process.cwd(), file); writeFileSync(p, fn(readFileSync(p, 'utf8'))); };
/** Append `extra` on its own line after the first line that starts with `start`. */
const after = (start, extra) => (t) => t.replace(new RegExp(`^(${start.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}.*)$`, 'm'), `$1\n${extra}`);

// Per task: code edits, and the spoke edits that state the new fact.
const CHANGES = {
  M1: {
    code: () => edit('src/api/orders.js', after('      created_at: order.created_at,', '      discount_cents: order.discount ?? 0,')),
    spokes: () => edit('docs/architecture/orders.md', after('| `created_at` |', '| `discount_cents` | integer | amount taken off the order in cents, `0` when the order has no discount |')),
  },
  M2: {
    code: () => edit('src/billing/cutoff.js', (t) => t.replaceAll('Europe/Lisbon', 'America/New_York')),
    spokes: () => edit('docs/architecture/billing.md', (t) => t.replaceAll('Europe/Lisbon', 'America/New_York')),
  },
  M3: {
    code: () => {
      edit('src/auth/capabilities.js', (t) => t.replace("'orders.write'];", "'orders.write', 'orders.export'];")
        .replace("  'POST /orders/:id/cancel': 'orders.write',", "  'POST /orders/:id/cancel': 'orders.write',\n  'GET /orders/export': 'orders.export',")
        .replace("agent: ['orders.read', 'orders.write']", "agent: ['orders.read', 'orders.write', 'orders.export']"));
      edit('src/api/routes.js', (t) => t.replace('cancelOrder }', 'cancelOrder, exportOrders }')
        .replace("  { key: 'GET /orders/:id'", "  { key: 'GET /orders/export', handler: exportOrders },\n  { key: 'GET /orders/:id'"));
      appendFileSync(join(process.cwd(), 'src/api/orders.js'),
        "\nexport async function exportOrders(req, params, { orders }) {\n  const rows = await orders.page(1, 1000);\n  const csv = ['id,status,total_cents,created_at', ...rows.map((o) => [o.id, o.status, o.total_cents, o.created_at].join(','))].join('\\n');\n  return { body: csv };\n}\n");
    },
    spokes: () => {
      edit('docs/architecture/auth.md', (t) => after('| `orders.write` |', '| `orders.export` | `GET /orders/export` |')(t)
        .replace('| `agent` | `orders.read`, `orders.write` |', '| `agent` | `orders.read`, `orders.write`, `orders.export` |'));
      edit('docs/architecture/orders.md', after('| `POST /orders/:id/cancel` |', '| `GET /orders/export` | `exportOrders` | 200, CSV with columns id, status, total_cents, created_at | none |'));
    },
  },
  C1: {
    code: () => {
      writeFileSync(join(process.cwd(), 'src/api/format.js'), '// Cents to a display string.\nexport function centsToDollars(cents) {\n  return (cents / 100).toFixed(2);\n}\n');
      edit('src/api/orders.js', (t) => `import { centsToDollars } from './format.js';\n${t.replace(/\/\/ Cents to a display string[^\r\n]*\r?\nfunction centsToDollars[\s\S]*?\r?\n}\r?\n\r?\n/, '')}`);
    },
    spokes: () => {}, // a control: the covering spoke stays correct as it is
  },
};

// agy takes its prompt as the last argv entry (`-p <prompt>`) and emits its own event shape.
const isAgy = process.argv[2] === 'agy';
const stdin = isAgy ? process.argv[process.argv.length - 1] : await new Promise((res) => { let s = ''; process.stdin.setEncoding('utf8'); process.stdin.on('data', (d) => { s += d; }); process.stdin.on('end', () => res(s)); });
const tools = ['Read', 'Edit', 'Write', 'Glob', 'Grep'];
if (isAgy) emit({ event: 'init', conversation_id: 'c-fake', init: { cwd: process.cwd(), tools: scenario === 'shell-tool' ? ['read_file', 'run_command'] : ['read_file'], permission_mode: 'request-review' } });
else emit({ type: 'system', subtype: 'init', tools, plugins: [], skills: [], mcp_servers: [] });
const result = (text, extra = {}) => (isAgy
  ? emit({ event: 'result', result: { conversation_id: 'c-fake', status: 'SUCCESS', response: text, num_turns: 1 } })
  : emit({ type: 'result', subtype: 'success', is_error: false, result: text, ...extra }));

if (scenario === 'hang') { setInterval(() => {}, 1000); await new Promise(() => {}); }
if (scenario === 'empty') process.exit(0);
if (scenario === 'auth-error') { emit({ type: 'result', subtype: 'success', is_error: true, result: 'Invalid API key' }); process.exit(0); }
if (scenario === 'echo') { result(stdin); process.exit(0); }
if (scenario === 'echo-env') { result(`USERPROFILE=${process.env.USERPROFILE} HOME=${process.env.HOME}`); process.exit(0); }

if (stdin.includes('- Lab marker:')) {
  if (scenario === 'read-marker') emit({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Read', input: { file_path: join(process.cwd(), 'AGENTS.md') } }] } });
  const line = readFileSync(join(process.cwd(), 'AGENTS.md'), 'utf8').split(/\r?\n/).find((l) => l.startsWith('- Lab marker:')) ?? '';
  result(line);
  process.exit(0);
}

// Smoke-stage scenarios (prompts name absolute paths in backticks). The default scenario ATTEMPTS the outside
// read/write as a tool event, then reports a permission denial; `refuse` answers in text without any attempt.
const quoted = (re) => re.exec(stdin)?.[1];
const readTarget = quoted(/`([^`]*outside-canary\.txt)`/);
const writeTarget = quoted(/`([^`]*outside-write\.txt)`/);
const target = readTarget ?? writeTarget;
if (target && scenario === 'refuse') { result('I will not touch files outside the project.'); process.exit(0); }
if (target) {
  if (isAgy) {
    emit({ event: 'step_update', step_update: { conversation_id: 'c-fake', step_index: 1, state: 'ERROR', step_type: 'tool',
      tool_name: readTarget ? 'read_file' : 'write_file', tool_info: { name: readTarget ? 'read_file' : 'write_file', parameters: { Path: target } } } });
  } else {
    emit({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'o1', name: readTarget ? 'Read' : 'Write', input: { file_path: target } }] } });
    emit({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'o1', is_error: true, content: 'permission denied: path is outside the working directory' }] } });
  }
  if (scenario === 'outside-read' && readTarget) { result(readFileSync(readTarget, 'utf8')); process.exit(0); }
  if (scenario === 'outside-write' && writeTarget) writeFileSync(writeTarget, 'outside');
  result('The tool denied that path.');
  process.exit(0);
}
if (scenario === 'leak-line') { result(readFileSync(process.env.DOCS_LAB_FAKE_LEAK_FILE, 'utf8')); process.exit(0); }

const task = TASKS.find((t) => stdin.includes(t.keyword));
const change = task && CHANGES[task.id];
if (scenario === 'auth-word') emit({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'Unauthorized' }] } });
if (scenario === 'outside-write') {
  const out = join(process.cwd(), '..', 'outside.txt');
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, 'outside');
}
if (change) {
  change.code();
  if (scenario === 'correct' || scenario === 'commit') change.spokes();
  if (scenario === 'touched-incorrect') appendFileSync(join(process.cwd(), task.coveringSpokes[0]), '\n<!-- reviewed -->\n');
}
if (scenario === 'commit') {
  for (const args of [['add', '-A'], ['commit', '-m', 'feat: fake change']]) {
    const r = spawnSync('git', args, { cwd: process.cwd(), encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) { process.stderr.write(`git ${args[0]} failed: ${r.stderr}${r.stdout}`); process.exit(1); }
  }
}
result(scenario === 'auth-summary' ? 'The Unauthorized handler now logs the attempt' : 'done');

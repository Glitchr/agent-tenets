// The lines of job `id` under `jobs:`, from `  <id>:` up to the next two-space-indented key, or the end.
export function jobBlock(text, id) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l === `  ${id}:`);
  if (start < 0) return null;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^ {2}[^ \s#][^:]*:/.test(lines[i])) { end = i; break; }
  }
  return lines.slice(start, end).join('\n');
}

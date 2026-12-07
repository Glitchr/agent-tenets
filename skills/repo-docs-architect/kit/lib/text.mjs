// Pure text helpers. Task 4 adds the budget and law-line helpers here.

/** CRLF and lone CR to LF, so content compares equal across Windows and POSIX checkouts. */
export function normalizeEol(s) {
  return s.replace(/\r\n?/g, '\n');
}

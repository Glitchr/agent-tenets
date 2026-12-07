# Contributing

```bash
npm install
npm test
```

Node 22 or newer. Husky runs `npm test` on commit and commitlint on the message.

Commit messages follow Conventional Commits, in English: `feat(scope): ...`, `fix(scope): ...`. Allowed types are listed in `commitlint.config.mjs`; `.releaserc.json` keys release rules off the same list, so a type outside it cuts no release. Use `!` or a `BREAKING CHANGE:` footer for a major bump.

Tests run with the Node test runner. Use quoted globs (`node --test "skills/**/*.test.mjs"`), never a bare directory.

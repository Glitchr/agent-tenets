# Contributing

```bash
npm install
npm test
```

Node 22 or newer. Husky runs `npm test` on commit and commitlint on the message.

Commit messages follow Conventional Commits, in English: `feat(scope): ...`, `fix(scope): ...`. Allowed types are listed in `commitlint.config.mjs`; `.releaserc.json` keys release rules off the same list, so a type outside it cuts no release. Mark a breaking change with `!` or a `BREAKING CHANGE:` footer. While the repo is on 0.x, a breaking change cuts a minor (0.1.0 to 0.2.0), not 1.0.0; leaving 0.x means changing the first rule in `.releaserc.json` to `"major"`. The `v0.0.0` tag on the first commit is what makes semantic-release count from 0.x, so it must stay on the remote.

Tests run with the Node test runner. Use quoted globs (`node --test "skills/**/*.test.mjs"`), never a bare directory.

# CLAUDE.md

`@kornorg/auth`: the org template's sign-in and permission code as one versioned npm package
(typescript-template#167). Every org app pins a version and runs it on its own database.
**This repository is public.** Never commit an account id, domain, key, token or secret;
tests use placeholders.

## Rules that keep it correct

- **No weakening.** Closed sign-up and invitations, the Terms gate, the two-factor policy (no
  emailed codes, no trusted devices, required by default), linking only between verified
  emails, database rate limits, a reset that ends every session, the server-side password
  policy and the account-deletion re-auth are the point of the package. No option may turn
  one off. An app adds checks through `plugins`; it never removes ours. A change that relaxes
  any of them needs the owner's yes and an ADR in typescript-template first. The only opt-outs so
  far are `rateLimit`, `accountDeletion: false` and `twoFactor: false` (ADR-0039), off by default.
- **No environment reads, no connections.** Everything an app knows comes in through
  `createAuth()` options. Never read `process.env` in `src/`.
- **Peers, not bundled.** better-auth, drizzle-orm, next, next-safe-action, react and zod are
  peerDependencies and stay external in `tsdown.config.mts`, so an app's plugins and tables
  are the same objects the package checks.
- **`./client` stays browser-safe.** Nothing it reaches may import better-auth's server code,
  `node:*`, or the database.
- **The schema is the template's.** Changing a column, a table or an index changes every
  app's migrations: say so at the top of the CHANGELOG entry and make it a minor or major.
- **Tests come with every change.** Integration tests run a real better-auth instance over
  PGlite. A security property gets a test that fails without it. The test kit
  (`src/testing/`) is run against `createAuth()` here too (`src/testing/*.test.ts`), so a
  change that breaks an app's suite breaks ours first.

## Releasing

- Merging to `main` publishes when `package.json`'s `version` is new on npm
  (`.github/workflows/release.yml`, trusted publishing with provenance, then the `v<version>`
  tag and Release). Never publish by hand, and never cut a Release by hand.
  Only the `publish` job holds `id-token: write`: keep checkouts, installs and package
  scripts out of it.
- Bump `version` and add a `## [<version>]` section to `CHANGELOG.md` in the same PR.
  `version-guard.yml` fails a PR that changes what ships without both.
  The version must be higher than every version on npm. Semver: patch for a
  fix (a security fix is a patch, released at once), minor for a new option or export, major
  for anything an app must change.
- Write the CHANGELOG entry for the app developer reading the Dependabot PR.

## Commands

```bash
pnpm install
pnpm check[:fix]   # Biome: tabs, width 100, double quotes, semicolons
pnpm typecheck     # tsc --noEmit (what CI's Type check runs)
pnpm test          # Vitest
pnpm build         # tsdown + scripts/postbuild.mjs into dist/
npm pack --dry-run # only dist/ (plus README, LICENSE, package.json) ships
```

CI comes from the reusable workflows in `lurking-walrus/gh-automation`, pinned by SHA, on
GitHub-hosted runners (public repository). Third-party actions are pinned by SHA.

No em dashes in prose, comments or messages.

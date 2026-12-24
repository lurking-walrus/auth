# Changelog

All notable changes to `@kornorg/auth` are recorded here, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). Each section is published as that version's
GitHub Release notes, so it is written for the app developer deciding whether to merge the
Dependabot PR that brings it in.

## [0.1.0]

The first release: the sign-in and permission code of `typescript-template` (its ADR-0012,
ADR-0029, ADR-0030 and ADR-0031), as a package an app pins instead of copying.

### Added

- `createAuth(options)` builds the better-auth instance the template's `src/lib/auth.ts`
  built, with everything it read from env, `@/db`, the legal config, the email sender and
  Stripe passed in as options (`db`, `secret`, `baseURL`, `legalVersion`, `signupEnabled`,
  `requireTwoFactor`, `requireEmailVerification`, `social`, `sendEmail`, `deleteAccountData`,
  `trustedOrigins`, `mobile`, `plugins`). The package reads no environment variables.
- Defaults are the template's hardened ones: sign-up closed apart from the first account and
  invitations, Terms consent on every sign-up, two-factor required, email verification
  required, linking only between verified emails, database rate limits, a password reset that
  ends every session, and account deletion that asks for DELETE, the password (or a fresh
  sign-in) and the second factor.
- `@kornorg/auth/schema`: the auth tables (`user`, `session`, `account`, `verification`,
  `rate_limit`, `two_factor`, `signup_invite`) with the template's exact columns. Re-export
  them from the app's schema; an app made from the template generates no migration.
- `@kornorg/auth/next`: `createAuthHelpers({ auth })` for `getSession`, `requireUser`,
  `requireRole`, `withApiSession` and the two-factor pages (`requireTwoFactorSetupUser`,
  `redirectIfSignedIn`); `createActionClients()` for `actionClient`, `authActionClient` and
  `adminActionClient`; `toNextJsHandler`.
- `@kornorg/auth/client`: the password policy and Zod schemas, invite-code tidying, roles,
  two-factor page helpers and the account-deletion rules, with no server imports.
- `@kornorg/auth/testing`: `defineAuthFlowSuite`, `defineTenantIsolationSuite` (with
  `discoverRoutes`, `discoverActions`, `callRoute`, `callAction`), `defineAccountPurgeSuite`,
  and `createTestDb` (PGlite, from the app's migrations or straight from its schema).
- Microsoft (Entra ID) sign-in, on the same terms as Google and Apple: registered only with
  an id and a secret, never signing up by itself, and followed by the second factor.
- `newInvite()` and `ROLES`, so an app's invite and role scripts import them instead of
  repeating them.

### Changed, compared with the template's copy

- The server-side password policy now also runs on `/reset-password` and `/change-password`.
  The template's check read `password` from the body, but those routes send `newPassword`,
  so only the length was enforced there.
- Account deletion runs the app's `deleteAccountData` first and then the package's
  `purgeAuthRows` (one-time values, invitations, then the user row). The template did billing,
  then its own purge in one function; the order of what goes is the same.
- The "too common" password message reads "That password is too common. Pick something
  else." The policy is unchanged.

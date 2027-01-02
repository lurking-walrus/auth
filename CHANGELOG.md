# Changelog

All notable changes to `@kornorg/auth` are recorded here, newest first. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). Each section is published as that version's
GitHub Release notes, so it is written for the app developer deciding whether to merge the
Dependabot PR that brings it in.

## [0.12.0] - 2027-01-01

Nothing changes unless you call the new function. No table changes, so no migration.

### Added

- `formPostProblems(html)` in `@kornorg/auth/testing`: checks that the server's rendering of
  your auth forms submits by POST. A form without `method="post"` that is submitted before the
  script has loaded puts its fields in the address bar. It reports every form that does not
  post, a `formmethod` that overrides one, and HTML with no form at all. If your app has its
  own test for this, you can replace it; see the README, "Forms that post".

## [0.11.0] - 2027-01-01

Nothing changes unless you import one of the two new entry points. No table changes, so no
migration.

### Added

- `@kornorg/auth/client-ip`: `createClientIp({ secret, label })` answers whose rate limit a
  request counts against, behind a CDN or proxy that proves itself with `x-origin-verify`. It
  returns `clientIp`, `formAddress`, `withClientIp`, `originVerifyValue` and the header name to
  give better-auth. Without the proof, sign-in believes no address unless you pass
  `trustConnectingAddress`. See the README, "Whose limit a request counts against".
- `@kornorg/auth/origin-verify`: `originVerifyValue(secret, label)`, the same proof for
  infrastructure code, without loading better-auth.

If you replace your own helper with this one, pass the `label` you already use, unchanged, and
your header name if it isn't `x-client-ip`.

## [0.10.0] - 2027-01-01

Nothing changes unless you pass a new option, with two small exceptions below. No table
changes, so no migration.

**Before upgrading:**

- `deleteAccountData` now gets `emailVerified` too. Code of yours that builds a
  `DeletedAccount` itself (a test calling your cleanup, say) has to add it.

### Added

- `createAuth({ twoFactor: false })`: no `/two-factor/*` routes, and two-factor is not
  required. An account that already has two-factor on can't sign in at all, by any method, so
  check for such accounts before turning it off. Set `requireTwoFactor: false` on
  `createCliAuth()` too, and `twoFactor: false` on `defineAuthFlowSuite()`.
- `createAuth({ rateLimit: { enabled, rules } })`: your rules are merged over the package's by
  path. `enabled: false` is for local development and end-to-end tests only.
- `createAuth({ accountDeletion: false })`: no `POST /account/delete`, for an app with its own
  deletion flow. Pass `accountDeletion: false` to `defineAuthFlowSuite()` too.
- `purgeAuthRows()` and the `PurgeTables` type are exported from `@kornorg/auth`, for that
  flow. It is not atomic, and it does no re-authentication.
- `emailVerified` on `DeletedAccount`.
- `AuthFlowOverrides` has `rateLimit`, so `defineAuthFlowSuite()` checks the package's limits
  whatever your app sets. Spread the overrides into `createAuth()` as before.

### Fixed

- Deleting an account now also removes the saved state of connecting a provider to it. It
  expired by itself after 10 minutes.

## [0.9.1] - 2026-12-31

Nothing to change. No table changes, so no migration.

### Fixed

- Reading the list of sign-in methods has its own limit, 30 a minute. It fell under better-auth's
  limit for sign-in attempts (3 per 10 seconds), so reloading the account page a few times made
  the section fail for a moment. Signing in, connecting, disconnecting and adding a password keep
  their limits.

## [0.9.0] - 2026-12-31

Nothing changes unless you use the new entry points, and no table changes for an app that
doesn't. An app that moves the template's CLI tables to `@kornorg/auth/cli/schema` has nothing
to migrate: names, columns and indexes are the same.

### Added

- `@kornorg/auth/cli`: the server half of command-line sign-in for a CLI built on cli-kit.
  `createCliAuth()` gives the approval decision, the token and revoke endpoints, the bearer
  check (`authenticate()`, `withCliBearer()`) and the signed-in devices.
- `@kornorg/auth/cli/schema`: the `cli_session` and `cli_auth_code` tables.
- `defineCliAuthSuite` in `./testing`: proves through your own routes that another account's,
  an expired, a revoked, a replaced and a deleted account's token are refused.

## [0.8.1] - 2026-12-31

Nothing to change. No table changes, so no migration.

### Fixed

- `safeNextPath()` now parses the path the way a browser does before accepting it, so a value
  that only looks like a path on your site falls back to the default. The returned path is the
  parsed form (a space comes back as `%20`). The two-factor redirect and
  `requireSession()`'s `next` use it.

## [0.8.0] - 2026-12-31

Nothing to change unless you pass `relay`. No behavior or table changes, so no migration.

### Deprecated

- The Google `relay` option of `createAuth()` and `googleSignIn()`, and the `GoogleRelay` type.
  Give each app its own Google client and leave `relay` out. It still works, and will be
  removed in a later version.

## [0.7.0] - 2026-12-30

Someone with a password account can connect Google to it. No table changes, so no migration.

**Before upgrading:**

- better-auth's `/link-social` now needs a sign-in from the last 5 minutes, or the account's
  password as `password` in the body. If your code calls `linkSocial()` from an older session,
  it gets `403 REAUTH_REQUIRED`.
- `/unlink-account` needs the same, refuses to remove a password
  (`PASSWORD_CANNOT_BE_REMOVED`) and refuses the last way in (`LAST_SIGN_IN_METHOD`).
- The text of `socialErrorMessage("account_not_linked")` changed.

To show it in the app, follow
[Connect Google to an existing account](https://github.com/lurking-walrus/auth#connect-google-to-an-existing-account).

### Added

- Connecting sign-in methods, on with `createAuth()` and `googleSignIn()`'s `plugins`: after a
  refused Google sign-in the browser that made it is prompted for the password, then Google is
  connected from the owner's session. Routes under `/sign-in-methods`: list, the waiting
  connection, finish it, disconnect, add a password to a Google-only account.
- `signInMethods` option (`isRecentSignIn`, `checkPassword`, and on `googleSignIn()`
  `passwordError`).
- `@kornorg/auth/sign-in-methods`: `ConnectPrompt`, `SignInMethods`, `usePendingSignInMethod`,
  `connectPromptMessage`. No styles of their own.
- `signInMethodsClient()`, `SIGN_IN_METHOD_ERROR`, `SIGN_IN_METHOD_MESSAGE` and
  `SIGN_IN_METHODS_PATH` in `@kornorg/auth/client` (and the root).
- `signInMethodsWiringProblems(auth)` in `@kornorg/auth/google`, for the app's own suite.

### Fixed

- `socialErrorMessage()` had no text for `email_does_not_match`, the code better-auth 1.7.32
  sends, or for `unable_to_link_account`.

## [0.6.0] - 2026-12-30

Google sign-in follows the app's email verification rule. No table changes, so no migration.

**Before upgrading:**

- `googleSignIn()` requires `requireEmailVerification`. It no longer compiles, and throws at
  startup, without it. Pass what `emailAndPassword.requireEmailVerification` has; with `true`,
  set `emailVerification.sendVerificationEmail` too, or nobody can verify.
- `createAuth()`: nothing to change, but `requireEmailVerification` (default `true`) now
  applies to Google as well. An account whose address is unverified, new or existing, gets no
  session from Google: the browser returns to `errorCallbackURL` with
  `?error=email_not_verified` and a new verification link is emailed.

With the rule on, a refused Google sign-up still creates the unverified account, so that the
emailed link can verify it. Apple and Microsoft are unchanged.

### Fixed

- A Google address that Google reports as unverified no longer gets a session when the app
  requires verification.
- When the Terms version changed, or an invitation was spent, while the person was at the
  provider, the callback answered with a 403 as raw JSON. It now redirects to
  `errorCallbackURL` with `?error=terms_not_accepted` or `?error=invite_refused`. The account
  is refused as before.
- `socialErrorMessage()` has text for those three codes.

## [0.5.0] - 2026-12-30

Continue with Google, for apps that use `createAuth()` and apps that call `betterAuth()`
themselves. No table changes to the package's schema, so no migration, and nothing to change:
without the new options an app behaves as before.

### Added

- `@kornorg/auth/google-button`: `GoogleButton`, to Google's branding rules (light, dark,
  neutral). A client component with inline styles only.
- `social.google.relay: { redirectURI, app }` in `createAuth()`: Google gets the fixed
  `redirectURI`, and `state` in the authorization URL starts with `<app>~`, for a relay that
  holds one OAuth client's one redirect address. Also covers `/link-social` and the
  `@better-auth/expo` authorization proxy.
- `@kornorg/auth/google`: `googleSignIn()` for a plain better-auth app, with the same rules:
  a sign-in never creates an account, a sign-up needs the current Terms and passes
  `isSignupAllowed`, the consent is recorded, linking needs a verified email on both sides.
  It turns on `encryptOAuthTokens`: read provider tokens through better-auth, not the table.
- `googleSignUpBody()` and `socialErrorMessage()` in `@kornorg/auth/client` (and the root).

## [0.4.0] - 2026-12-30

**Before upgrading:** the root entry point exports fewer names. No table changes, so no
migration. `./client`, `./schema`, `./next` and `./testing` export the same names as before.

### Removed from `@kornorg/auth`

These are pieces `createAuth()` wires up itself. If your code imports one, this version stops
compiling there.

| Removed | Instead |
| --- | --- |
| `hardenedAuthOptions`, `PASSWORD_RESET_POLICY`, `socialProvidersFrom`, `AUTH_RATE_RULES`, `USER_ADDITIONAL_FIELDS`, `durationLabel`, `passwordPolicyRefusal` | `createAuth()` applies them |
| `mobileAuth`, `expoOriginPlugin` | the `mobile` option of `createAuth()` |
| `twoFactorPlugins`, `twoFactorGuard`, `twoFactorRequestRefusal`, `twoFactorRedirectFor`, `staleSignInRefusal`, `socialSecondFactor`, `isSocialSignInPath`, `isSocialCallbackPath`, `authenticatorLabel`, `FRESH_SIGN_IN_SECONDS`, `TWO_FACTOR_CHALLENGE_SECONDS`, `TWO_FACTOR_COOKIE_NAME` | `createAuth()` and its `requireTwoFactor` option |
| `admitSignup`, `emailSignUpGate`, `redeemInviteOnCreate`, `inviteHashFromCreation`, `closedSignupMessage`, `CONSENT_MESSAGE`, `publicSignupOpen`, `socialSignUpGate`, `socialSignUpConsent`, `stampSocialSignUpConsent` | `createAuth()` and its `signupEnabled` and `legalVersion` options |
| `generateInviteCode`, `hashInviteCode` | `newInvite()`, `inviteHashOf()` or `createInvite()` |
| `accountDeletion`, `AccountDeletionOptions`, `hashedAccountId`, `totpKey`, `verifyTotp` | the `deleteAccountData` option of `createAuth()` |
| `purgeAuthRows`, `PurgeTables`, `AUTH_EXPLICITLY_PURGED`, `AUTH_NOT_USER_DATA`, `cascadesFromUser`, `directUserColumn` | `createAuth()` purges; `defineAccountPurgeSuite` from `./testing` checks coverage |

### Changed

- `better-auth/next-js` is loaded by the first request of an instance that uses
  `nextCookies()`, not when the package is imported. With `nextCookies: false` it is never
  loaded by `@kornorg/auth`. Nothing to change.

## [0.3.2] - 2026-12-29

No table changes, so no migration. Types only.

### Fixed

- `typeof auth.$Infer.Session.user` has `twoFactorEnabled`, from the two-factor plugin
  `createAuth()` always adds. The field is `boolean | null | undefined`. Two kinds of code stop
  compiling: a value typed as that user but built without the field (a test fixture), and passing
  the user where `twoFactorEnabled?: boolean` is expected (compare with `=== true` instead).

## [0.3.1] - 2026-12-29

No table changes, so no migration. Types only.

### Fixed

- `typeof auth.$Infer.Session` has the fields that the app's `plugins` add, such as
  `activeOrganizationId` from better-auth's `organization()`. This needs the list to have a
  known length, as with plain better-auth: an array written in place, or one typed as a tuple.

## [0.3.0] - 2026-12-29

**Before upgrading:** `createAuth()` now refuses a secret under 32 characters. Check the length
in every environment, including the placeholder a build or CI job uses. No table changes, so no
migration.

### Before upgrading: what an app may have to do

- `createAuth()` throws when the secret it signs with (`secret`, or the first of `secrets`) is
  under 32 characters.
  - Build or CI placeholder: make it 32 characters or more. No data depends on it.
  - A real short secret: don't replace it, or every authenticator enrolment stops working.
    Rotate instead: keep it as `secret` and add
    `secrets: [{ version: 1, value: <new, 32 or more> }]`. Everyone signs in again with the same
    authenticator. See "Rotating the secret" in the README.
- Code that reads `account.accessToken` or `account.refreshToken` from the table must use
  `auth.api.getAccessToken` instead: both are now stored encrypted.
- A client that keeps the session token itself, not as a cookie, must take the new one from the
  change-password response.
- A provider added through `plugins` whose plain tokens are an even number of hex characters
  would be mistaken for ciphertext, so those people have to sign in with it again.

### Changed

- OAuth access and refresh tokens are now stored encrypted. Plain-text rows keep working and
  are encrypted at the next sign-in or refresh, so there is nothing to run. Rolling back to an
  earlier version after this one leaves the encrypted tokens unreadable to it until each person
  signs in with the provider again.
- The server records `legalAcceptedAt` at an email sign-up. A value the client sends is
  accepted and replaced, so installed apps that send one keep working.
- `/update-user` (and `auth.api.updateUser`) answers 400 when asked to change
  `legalAcceptedVersion` or `legalAcceptedAt`. Server code that writes the `user` row, such as
  a screen that records new Terms, is not affected.
- A password change signs out the account's other sessions, whatever `revokeOtherSessions`
  says. The browser that made the change gets a new session cookie.

### Added

- `secrets`: versioned secrets, so the secret can be rotated without breaking two-factor.
- `defineAuthFlowSuite` checks the two rules above for the Terms fields and the password
  change, so it can turn red for an app whose plugins undo them.
- README notes on builds without env validation, and on the breached-password check: the
  built-in list stays short, and `haveIBeenPwned()` can be passed in `plugins`.

### Fixed

- Plugins with their own tables work: the tables passed in `createAuth({ schema })` under the
  plugin's model names (`organization`, `member`, `invitation`) now reach the database adapter.
  Before, better-auth failed with "Drizzle schema mismatch". A plugin model that would be
  stored in one of this package's tables makes `createAuth()` throw.
- `createActionClients(helpers, { base })` accepts the app's own next-safe-action client,
  `handleServerError` included, and the three clients keep its types (`parsedInput`, `ctx`,
  `serverError`).

## [0.2.0]

No table changes, so no migration. The test kit catches wirings it used to pass. An app wired
as the README shows stays green with no edits, with the exceptions under "What can turn red".

### Changed: what can turn red

- `defineAuthFlowSuite` sends a request from another origin with a valid session cookie and
  expects a 403. It fails if `advanced.disableCSRFCheck` or `advanced.disableOriginCheck` is
  set, or if `trustedOrigins` covers any site. `build` must return the better-auth instance
  itself (what `createAuth()` returns), not a wrapper around its `handler`.
- `defineTenantIsolationSuite` fails a `check` that returns `undefined`. Return what the call
  answered, or say why there is nothing in the spec: `{ check, noOutput: "why" }`.
- A `check` that returns a `Response` now has its body compared. One that was already read
  fails: return the text that was read instead.
- `discoverActions` throws on a `"use server"` inside a file, which no test can call. Move
  the function into a module that starts with `"use server"`.

### Added: two checks to turn on

- `defineAuthFlowSuite({ app: { auth, policy: { signupEnabled, requireTwoFactor } } })`
  fails when the app's real auth object, built without the suite's overrides, was not built
  with that policy or not built by `createAuth()`.
- `defineAccountPurgeSuite({ ..., deletion: { createDb, seed, deleteAccountData } })` seeds
  an account, deletes it and fails if any table still names it, or if `seed` left a table in
  `explicitlyPurged` without a row. Without `deletion` the suite only checks the lists.

## [0.1.1]

No table changes, so no migration. Two things can turn an app's CI red, both on purpose: an
option that switches off a protection now throws, and the tenant-isolation suite finds routes
and actions it used to miss.

### Fixed

- `drizzle-kit` and other CommonJS loaders can read the package: every entry point has a
  `default` export condition next to `import`. Drop any `NODE_OPTIONS=--conditions=import`.
- `next`, `react` and `next-safe-action` are optional peers (only `./next` needs them), and
  `vitest` 4 is accepted as well as 5.
- An app that passes its own `schema` tables gets them used by the sign-up switch and the
  invitations too, not only by better-auth.
- A failed account deletion logs the kind of error and its code, not the message, which for a
  database error lists the query's values.
- `defineTenantIsolationSuite` fails when it is given no tables to compare.
- `discoverRoutes` and `discoverActions` find `export { handler as GET }` lists and a
  `"use server"` that follows a comment, and refuse `export * from`, which hides names.

### Changed

- `createAuth()` throws on `advanced.disableCSRFCheck`, `advanced.disableOriginCheck`,
  `advanced.ipAddress.disableIpTracking` and a `trustedOrigins` entry that matches every origin.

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

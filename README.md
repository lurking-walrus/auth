# @kornorg/auth

Sign-in and permissions for Lurking Walrus Next.js apps, extracted from the org's
`typescript-template` so every app pins a version of the same code instead of copying it.
Built on [better-auth](https://www.better-auth.com/) and Drizzle over Postgres. Each app
runs it on its own database: no app shares another's users or sessions.

Design: [typescript-template#167](https://github.com/lurking-walrus/typescript-template/issues/167).
Standard: `standards/engineering.md` in the org standards repository ("Authentication and authorization").
Decisions it carries: the template's ADR-0012, ADR-0029, ADR-0030, ADR-0031 and ADR-0039.

What every app gets, with nothing to turn on (some can be
[left out or changed](#leaving-parts-out)):

- **Closed sign-up.** Only a new install's first account signs up freely; after that,
  single-use invitations (stored as a SHA-256, expiring, optionally bound to one address).
  `signupEnabled: true` opens it.
- **Terms consent.** Every sign-up, by email or by Google, Apple or Microsoft, must carry the
  current legal version. Checked on the server. The server records when it was accepted, and
  `/update-user` can't change either field.
- **Two-factor required** (authenticator app and backup codes; no emailed codes, no trusted
  devices), after a password and after a social sign-in alike. `requireTwoFactor: false`
  makes it optional per person.
- **A password change signs out the account's other sessions.**
- **Account linking** by itself only when both sides have a verified email; otherwise
  [from the owner's own session](#connect-google-to-an-existing-account), after the password.
- **Rate limits in the database**, so they hold across Lambda instances.
- **A password reset signs the account out everywhere.**
- **The password policy on the server** (12 characters or more,
  [a short list of common passwords](#common-and-breached-passwords) refused), on sign-up,
  reset and change.
- **Google, Apple and Microsoft access and refresh tokens encrypted** in the database.
- **Self-serve account deletion** at `POST /api/auth/account/delete`: typed DELETE, the
  password (or a sign-in from the last 5 minutes), the second factor; never by a token.
- **Ownership and roles**: `ownedBy()`, `assertOwnedRefs()`, and `user`/`admin` roles that
  nobody can set for themselves.
- **A test kit** that runs these checks, plus cross-account isolation, in the app's own suite.

## Install

```bash
pnpm add --save-exact @kornorg/auth
pnpm add better-auth drizzle-orm zod     # peers, if not already there
pnpm add next next-safe-action react     # peers of @kornorg/auth/next; react also of ./google-button and ./sign-in-methods
pnpm add -D vitest @electric-sql/pglite drizzle-kit                # for the test kit
```

Pin the exact version (no `^`). Every update then arrives as its own Dependabot PR, and it
merges only when the app's own tests pass (see [Taking updates](#taking-updates)).

Node 24 or later. ESM only.

## Entry points

| Import | What it is |
| --- | --- |
| `@kornorg/auth` | `createAuth()`, password policy, roles, ownership helpers, invitations, account deletion, errors |
| `@kornorg/auth/client` | The browser-safe rules: password policy and Zod schemas, invite-code tidying, roles, two-factor page helpers, deletion rules |
| `@kornorg/auth/schema` | The Drizzle tables, for the app to re-export from its own schema |
| `@kornorg/auth/google` | `googleSignIn()`: [Google sign-in](#continue-with-google) for an app that calls `betterAuth()` itself |
| `@kornorg/auth/google-button` | `GoogleButton`, the "Continue with Google" button (React) |
| `@kornorg/auth/sign-in-methods` | [`ConnectPrompt` and `SignInMethods`](#connect-google-to-an-existing-account), for the sign-in and account pages (React) |
| `@kornorg/auth/next` | `createAuthHelpers()` (sessions, pages, JSON routes), `createActionClients()`, `toNextJsHandler` |
| `@kornorg/auth/client-ip` | `createClientIp()`: [whose rate limit a request counts against](#whose-limit-a-request-counts-against), behind a CDN or proxy (server only) |
| `@kornorg/auth/origin-verify` | `originVerifyValue()`, the CDN's proof, for infrastructure code. Only `node:crypto` |
| `@kornorg/auth/cli` | `createCliAuth()`: [command-line sign-in](#command-line-sign-in), the server half |
| `@kornorg/auth/cli/schema` | The two tables it needs |
| `@kornorg/auth/testing` | The test kit: test database, auth-flow suite, tenant-isolation suite, account-purge coverage, a check that auth forms post |

## What is public

The names the twelve entry points export, the `createAuth()` options and the tables in
`./schema`. Nothing else: a file inside `dist/`, the plugins and hooks `createAuth()` adds, and
their order can change in any release. `src/public-api.test.ts` lists every exported name.

While the version is 0.x, a minor release (0.4.0, 0.5.0) may remove or change a public name,
and its CHANGELOG entry says what to do. A patch release does not. Pin the exact version.

## Wire it up

### 1. The schema

Re-export the tables from the app's own Drizzle schema, so the app's `drizzle-kit generate`
writes the migrations:

```ts
// src/db/schema.ts
import { user } from "@kornorg/auth/schema";

export * from "@kornorg/auth/schema";

// The app's own tables. One that holds a person's data references user.id with
// onDelete: "cascade", or is deleted in deleteAccountData (step 2).
export const note = pgTable("note", {
	id: text("id").primaryKey(),
	userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
	// ...
});
```

```bash
pnpm db:generate --name auth-tables   # drizzle-kit generate
pnpm db:migrate
```

An app made from the template already has these tables with these exact columns, so the
switch generates no migration. A new version of this package that changes a table says so in
its CHANGELOG entry; generate and commit the migration in the Dependabot PR that brings it.

### 2. The auth instance

```ts
// src/lib/auth.ts
import { AccountDeletionBlockedError, createAuth } from "@kornorg/auth";
import { eq } from "drizzle-orm";
import { LEGAL_VERSION } from "@/content/legal/config";
import { db } from "@/db";
import { supportRequest } from "@/db/schema";
import { env } from "@/env";
import { sendEmail } from "@/lib/email";

export const auth = createAuth({
	db,
	secret: env.BETTER_AUTH_SECRET,
	baseURL: env.NEXT_PUBLIC_APP_URL,
	legalVersion: LEGAL_VERSION,
	signupEnabled: env.NEXT_PUBLIC_SIGNUP_ENABLED,
	requireTwoFactor: env.REQUIRE_TWO_FACTOR,
	requireEmailVerification: env.NODE_ENV === "production",
	social: {
		google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET },
		apple: { clientId: env.APPLE_CLIENT_ID, clientSecret: env.APPLE_CLIENT_SECRET },
	},
	sendEmail: ({ to, subject, text }) => sendEmail({ to, subject, text }),
	// The app's part of deleting an account, before the auth rows go. `account.emailVerified`
	// says whether rows matched by address alone are really this person's.
	deleteAccountData: async (account) => {
		try {
			await cancelBilling(account.id);
		} catch {
			throw new AccountDeletionBlockedError(
				"Your subscription couldn't be cancelled, so the account wasn't deleted. Try again in a minute.",
			);
		}
		if (account.emailVerified) {
			await db.delete(supportRequest).where(eq(supportRequest.email, account.email.toLowerCase()));
		}
	},
	mobile: { appScheme: APP_SCHEME, development: env.NODE_ENV === "development" },
});

export type Session = typeof auth.$Infer.Session;
```

The package reads no environment variables: everything comes in as an option.

| Option | Default | What it does |
| --- | --- | --- |
| `db` | required | The app's Drizzle Postgres database, or a function returning it |
| `secret` | required | 32 or more random characters; signs sessions and encrypts two-factor secrets and OAuth tokens |
| `secrets` | none | Versioned secrets for [rotation](#rotating-the-secret) |
| `baseURL` | required | The app's URL; its host labels the authenticator entry |
| `legalVersion` | required | The Terms version a sign-up must carry |
| `sendEmail` | required | Sends `{ kind, to, subject, text, url }` for reset and verification links |
| `signupEnabled` | `false` | Anyone may sign up without an invitation |
| `requireTwoFactor` | `true` (`false` with `twoFactor: false`) | Every account needs an authenticator before using the app |
| `twoFactor` | `true` | `false` mounts no two-factor route: [leaving parts out](#leaving-parts-out) |
| `rateLimit` | on, the package's rules | `{ enabled, rules }`: [leaving parts out](#leaving-parts-out) |
| `accountDeletion` | `true` | `false` mounts no `POST /account/delete` |
| `requireEmailVerification` | `true` | A password or Google sign-in waits for a verified email |
| `social` | none | `google` (`relay` optional, deprecated), `apple`, `microsoft` (`tenantId` optional), each on only with id and secret |
| `signInMethods` | 5 minutes, better-auth's verifier | `{ isRecentSignIn, checkPassword }`: the app's own rules for [connecting sign-in methods](#connect-google-to-an-existing-account) |
| `deleteAccountData` | none | The app's cleanup before the auth rows go; throw to stop |
| `trustedOrigins` | none | Origins trusted on top of `baseURL` |
| `mobile` | none | `{ appScheme, development }` for an Expo app |
| `plugins` | none | More better-auth plugins, after this package's, before `nextCookies()` |
| `schema` | this package's | The auth tables, if the app defines its own copies, and the tables `plugins` bring |
| `linkExpirySeconds` | `3600` | Lifetime of reset and verification links |
| `nextCookies` | `true` | Add better-auth's `nextCookies()` last |
| `advanced` | none | Passed to better-auth (cookie prefix, IP headers) |

`createAuth()` throws on the better-auth options that would switch off its CSRF and origin
checks or its client-address tracking (which the rate limits need). `plugins` is for adding
checks; never use a plugin to undo one of the package's (the test kit would catch most).

#### Leaving parts out

For an app that can't use a part yet. Leave these options out and nothing changes.

**`twoFactor: false`**, for an app without two-factor pages. No `/two-factor/*` route exists,
and `requireTwoFactor` is off (passing `requireTwoFactor: true` with it throws). The tables and
the `twoFactorEnabled` field stay, so there is no migration.

- An account that already has two-factor on **can't sign in, by any method**: the app can't ask
  for its code, and won't let it in on less. A password or ID-token sign-in answers 403
  `TWO_FACTOR_UNAVAILABLE`; a Google redirect comes back with `?error=TWO_FACTOR_UNAVAILABLE`.
  Check for such accounts before you turn it off.
- Sessions they already have keep working, a password change included. Deleting the account
  still asks for a code.
- `createCliAuth()` and `createAuthHelpers()` don't take this option: give `createCliAuth()`
  `requireTwoFactor: false`.
- The types of `auth.api` still list the two-factor methods; they aren't there at run time.

**`rateLimit`** changes the limits, which stay counted in the database:

```ts
createAuth({
	// ...
	rateLimit: {
		// Merged over the package's rules by path. `false` removes the limit on that path.
		rules: { "/sign-in/email": { window: 60, max: 10 } },
	},
});
```

`window` (seconds) and `max` must be positive integers. A path may end in `*`; an exact path
wins over a wildcard. **`enabled: false` is for local development and end-to-end tests only.**
Never let it reach production: nothing then slows down password or code guessing.

**`accountDeletion: false`**, for an app that keeps its own deletion flow. There is no
`POST /account/delete`, and passing `deleteAccountData` with it throws, since it would never
run. Your flow then owns everything that endpoint did: the typed confirmation, the password or
a fresh sign-in, the second factor, refusing tokens, and clearing the session cookie. For the
auth rows, delete your own rows that have no foreign key to `user.id`, then:

```ts
import { purgeAuthRows } from "@kornorg/auth";

await purgeAuthRows(db, { id: user.id, email: user.email }); // from the session, never the request
```

It removes the account's `verification` rows (reset tokens, challenges, provider-link states),
the invitations naming its address and the user row, with everything that cascades from it.
Pass your own tables as a third argument if you define them. It is **not atomic**: Neon's HTTP
driver has no interactive transactions, so each statement commits by itself. The user row goes
last, so after a failure the account is still there and running it again finishes. With a
driver that has transactions, pass the transaction in place of `db`.

#### The secret, and builds

Generate one with `openssl rand -base64 32`. `createAuth()` throws on a secret under 32
characters and there is no option to allow one. A build that runs without the app's env
validation (CI, `SKIP_ENV_VALIDATION`) still evaluates `createAuth()`, so give the build step
a placeholder of 32 characters or more, never a real secret:

```yaml
env:
  SKIP_ENV_VALIDATION: "1"
  BETTER_AUTH_SECRET: build-only-placeholder-not-a-real-secret
```

Keep the app's env validation on where it runs, so a placeholder can't reach production.

#### Rotating the secret

Don't just replace `secret`: it encrypts every authenticator enrolment, and they would all
stop working. Keep the old value in `secret` and add the new one to `secrets`:

```ts
createAuth({
	// ...
	secret: env.BETTER_AUTH_SECRET, // unchanged: reads what was encrypted before rotating
	secrets: [{ version: 1, value: env.BETTER_AUTH_SECRET_1 }],
});
```

The next time, put a higher version first and keep the earlier entries:
`[{ version: 2, value: ... }, { version: 1, value: ... }]`.

- The first entry signs and encrypts and needs 32 characters. `secret` and later entries only
  decrypt, so a shorter old secret can be rotated away from this way.
- Rotating signs everyone out, and ends sign-ins in progress and unopened email-verification
  links. People sign in again with the same authenticator and backup codes.
- Stored values are not re-encrypted all at once. OAuth tokens are rewritten at the next
  sign-in or refresh, but an authenticator secret stays under the key it was enrolled with.
  Removing an old key locks out whoever still has data under it, until they enrol again or an
  operator helps. After a leak of the old secret, have people turn two-factor off and on
  (where it is required, reset their enrolment) and only then remove the key.
- better-auth also reads a `BETTER_AUTH_SECRETS` environment variable when `secrets` is not
  given. `createAuth()` does not check the length of what comes from there, so pass `secrets`.

#### OAuth tokens

`account.accessToken` and `account.refreshToken` are encrypted with the secret. Read them
through better-auth (`auth.api.getAccessToken`), not from the table. A plain-text row from an
earlier version is still read, and is encrypted at the next sign-in or refresh. `idToken` is
not encrypted: better-auth has no setting for it.

#### Common and breached passwords

The built-in list is short on purpose. It ships in `@kornorg/auth/client` too, so a large
list would be weight in every browser bundle, and the 12-character minimum already rules out
most published common passwords. It is not the breached-password check of NIST SP 800-63B,
which needs a corpus far too large to bundle. For that, add better-auth's plugin:

```ts
import { haveIBeenPwned } from "better-auth/plugins";

createAuth({ /* ... */ plugins: [haveIBeenPwned()] });
```

It checks on sign-up, reset and change by sending the first 5 characters of the password's
SHA-1 hash to `api.pwnedpasswords.com`, and refuses the password change when the service
can't be reached. It is off by default because it adds that outside call: check the app's
privacy page covers it before turning it on.

### 3. The route handler

```ts
// src/app/api/auth/[...all]/route.ts
import { toNextJsHandler } from "@kornorg/auth/next";
import { auth } from "@/lib/auth";

export const runtime = "nodejs";
export const { GET, POST } = toNextJsHandler(auth);
```

#### Whose limit a request counts against

better-auth limits sign-in per client address, and an address header is only as good as whoever
set it. Behind a CDN or edge proxy, `createClientIp()` believes the visitor's address only with
the CDN's proof:

```ts
// src/lib/client-ip.ts
import { createClientIp } from "@kornorg/auth/client-ip";

export const clientIp = createClientIp({
	secret: env.BETTER_AUTH_SECRET,
	label: "my-app:cloudfront-origin-verify",
});

// createAuth({ advanced: { ipAddress: { ipAddressHeaders: [clientIp.header] } }, ... })

// src/app/api/auth/[...all]/route.ts
const handlers = toNextJsHandler(auth);
export const GET = async (request: Request) => handlers.GET(await clientIp.withClientIp(request));
export const POST = async (request: Request) => handlers.POST(await clientIp.withClientIp(request));
```

The CDN sets both headers on every request, replacing whatever the visitor sent:
`x-viewer-ip` (the address that connected to it) and `x-origin-verify`. Infrastructure code
works out the second from `./origin-verify`, which loads only `node:crypto`:

```ts
import { originVerifyValue } from "@kornorg/auth/origin-verify";

originVerifyValue(secret, "my-app:cloudfront-origin-verify"); // same secret, same label
```

| Returned | What it is |
| --- | --- |
| `header` | The header better-auth is told to read, `x-client-ip` unless you pass `header` |
| `withClientIp(request)` | The request with that header set from `clientIp`, or removed. Never the caller's value |
| `clientIp(headers)` | The visitor's address for sign-in, or null |
| `formAddress(headers)` | The address for a limit on your own forms: the proven one, else the last `x-forwarded-for` entry, else `"unknown"` |
| `originVerifyValue()` | The proof for this `secret` and `label` |

- **Without the proof, `clientIp` is null** and those requests share one limit. A missing secret
  counts as no proof.
- **`trustConnectingAddress: true`** makes `clientIp` use the last `x-forwarded-for` entry
  instead. Pass it only when what is directly in front of the app appends the connecting address
  itself, as API Gateway does. Otherwise the caller writes that entry and gets a new limit with
  each new value. The address appended may be a proxy's, which several visitors share. For
  `next dev` and tests, which have no CDN, pass `trustConnectingAddress: !isProduction`.
- **`keepUnparsedFormAddress: true`** lets `formAddress` use a last entry that is not an IP
  address as it is, for end-to-end tests that send one made-up value per run. The same
  condition applies.
- IPv6 addresses are counted by their /64.
- The `label` is used exactly as given. Changing it, or giving the CDN a different one, makes
  every request unproven. After rotating the secret, update the CDN with the app.

### 4. Sessions, pages and actions

```ts
// src/lib/auth/session.ts
import { createActionClients, createAuthHelpers } from "@kornorg/auth/next";
import { auth } from "@/lib/auth";

export const helpers = createAuthHelpers({ auth });
export const {
	getSession,
	requireUser, // pages and actions: sign-in, then two-factor setup, then the user
	requireRole, // a 404 for anyone without the role
	requireTwoFactorSetupUser, // the /two-factor/setup page
	redirectIfSignedIn, // the /two-factor code page
	withApiSession, // JSON routes: 401, or 403 {"error":"two_factor_required"}
} = helpers;
export const { actionClient, authActionClient, adminActionClient } = createActionClients(helpers);
```

Whether two-factor is required is read from the instance `createAuth()` built, so the
helpers and the server can't disagree. Paths default to the template's (`/sign-in`,
`/dashboard`, `/two-factor/setup`); pass `signInPath`, `defaultNext` or
`twoFactorSetupPath` to change them.

An app with its own next-safe-action client (`handleServerError`, logging middleware) passes it
as `createActionClients(helpers, { base })`; the three clients keep its types. Add
`useValidated()` to the returned clients, not to `base`.

Scope every query with `ownedBy()` and check every id a client sent with `assertOwnedRefs()`:

```ts
import { assertOwnedRefs, ownedBy } from "@kornorg/auth";

await db.update(note).set(input).where(ownedBy(note.userId, user.id, eq(note.id, input.id)));
await assertOwnedRefs(db, user.id, [{ table: folder, label: "Folder", id: input.folderId }]);
```

### Plugins with their own tables

A plugin such as better-auth's `organization()` needs tables. Define them in the app's schema
and pass each under the plugin's model name, with any table the plugin adds a column to:

```ts
createAuth({
	// ...
	plugins: [organization()],
	schema: { session, organization: organizationTable, member, invitation },
});
```

A plugin model that would be stored in one of the package's tables is refused. A table with a
`userId` cascades from `user.id`; one without goes in the account-purge lists (test kit).

### 5. Forms

`@kornorg/auth/client` has no server imports, so a form checks exactly what the server will:
`passwordError`, `passwordScore`, `signUpSchema`, `normalizeInviteCode`,
`deletionRequestRefusal`, `twoFactorErrorMessage`, `safeNextPath`.

Give every auth form `method="post"`, and [test it](#forms-that-post).

### 6. Operator scripts

An invite script imports `newInvite()` (a code and the hash to store) or `createInvite(db, …)`;
a role script imports `ROLES`. The template's scripts repeated these lines by hand.

## Continue with Google

Google signs a person in from the sign-in page and creates an account only from the sign-up
page, after its Terms checkbox. A social account links to an existing one only when both sides
have a verified email.

### The buttons

```tsx
"use client";
import { GoogleButton } from "@kornorg/auth/google-button";
import { googleSignUpBody, socialErrorMessage } from "@kornorg/auth/client";

// Sign-in page
<GoogleButton
	mode="sign-in"
	onClick={() =>
		authClient.signIn.social({
			provider: "google",
			callbackURL: "/dashboard",
			errorCallbackURL: "/sign-in",
		})
	}
/>

// Sign-up page, enabled once the Terms checkbox is ticked
<GoogleButton
	mode="sign-up"
	disabled={!accepted}
	onClick={() =>
		authClient.signIn.social(
			googleSignUpBody({
				legalVersion: LEGAL_VERSION,
				inviteCode, // only while sign-up is closed
				callbackURL: "/dashboard",
				errorCallbackURL: "/sign-up",
			}),
		)
	}
/>
```

Both pages show `socialErrorMessage(searchParams.get("error"))` when it isn't null, and the
`error.message` that `signIn.social()` returns when the server refuses before Google (Terms,
closed sign-up). If the Terms version changes, or an invitation is spent, while the person is
at Google, no account is created and the browser comes back to `errorCallbackURL` with
`?error=terms_not_accepted` or `?error=invite_refused`.

### Unverified addresses

With `requireEmailVerification` on, an account whose email is unverified gets no session from
Google, as it gets none from a password: the browser comes back with
`?error=email_not_verified` and a verification link is emailed (on a later sign-in, with
`emailVerification.sendOnSignIn`, which `createAuth()` sets). A first sign-up still creates the
unverified account, so that the link can verify it.

`GoogleButton` takes `mode`, `onClick`, `disabled`, `theme` (`light`, `dark`, `neutral`),
`label` (Google's three texts), `className` and `style` (layout only). It uses inline styles, so
a Content-Security-Policy needs `style-src 'unsafe-inline'`; a nonce does not cover a `style`
attribute.

### With `createAuth()`

```ts
createAuth({
	// ...
	social: {
		google: {
			clientId: env.GOOGLE_CLIENT_ID,
			clientSecret: env.GOOGLE_CLIENT_SECRET,
		},
	},
});
```

### With `betterAuth()`

```ts
import { googleSignIn } from "@kornorg/auth/google";

const google = googleSignIn({
	clientId: env.GOOGLE_CLIENT_ID,
	clientSecret: env.GOOGLE_CLIENT_SECRET,
	legalVersion: LEGAL_VERSION,
	// Required. The same value as emailAndPassword.requireEmailVerification; when true, set
	// emailVerification.sendVerificationEmail too.
	requireEmailVerification: true,
	isSignupAllowed: () => false, // () => true for an app anyone may join
});

export const auth = betterAuth({
	// ...
	socialProviders: google.socialProviders,
	account: google.account,
	user: { additionalFields: { ...google.userFields } },
	plugins: [...google.plugins, nextCookies()],
});
```

The app's user table needs the two columns `legalAcceptedVersion` (text) and `legalAcceptedAt`
(timestamp), as in `@kornorg/auth/schema`; add them with a migration. The instance refuses to
start when `userFields` is missing. The hook that stamps them, or refuses the account, comes
with `plugins` and runs beside the app's own `databaseHooks`.

- `isSignupAllowed(inviteCode)` is asked before the person goes to Google. It only admits: an
  app with single-use invitations spends them itself.
- The hook applies to every account created at `/callback/:provider`. Another social provider
  in the same app needs `disableImplicitSignUp` and the same `googleSignUpBody()` shape.
- `/update-user` can no longer change the two consent fields.
- better-auth's `oneTap` creates accounts on a route these checks don't cover: don't add it.

### The relay (deprecated)

**Deprecated in 0.8.0: give each app its own Google client and leave `relay` out.** It still
works, and will be removed in a later version.

Google's console allows no wildcard redirect addresses, so apps sharing one client send Google
one fixed address. With `relay`, `redirectURI` goes in both the authorization and the token
request, and `state` in the URL is `<app>~<state>`. The relay removes the `<app>~` prefix and
redirects to `https://<app>/api/auth/callback/google` with the rest of the query unchanged.
better-auth's stored state, cookie and PKCE verifier are untouched.

- `app` is the public host only: no scheme, port or path. `redirectURI` must be https
  (http on localhost).
- The app must serve better-auth at `/api/auth`, the default.
- Don't combine it with better-auth's `oAuthProxy`, which rewrites the same two values.

## Connect Google to an existing account

On by default with `createAuth()` and with `googleSignIn()`'s `plugins`. No table changes.

### How it behaves

| Someone picks "Continue with Google" and | What happens |
| --- | --- |
| the account with that address has verified it, and so has Google | Google is connected and they are signed in |
| the account's address is unverified, and Google's is verified | Refused (`account_not_linked`). That browser, for 10 minutes, is shown "You already have an ... account with this email. Enter your password to connect Google." After the password sign-in the connection starts by itself and returns them where they were going |
| Google hasn't verified the address | Refused, with no prompt |

An address alone never connects anything. The connection is made from the owner's own session,
through better-auth's `/link-social`, whose state is bound to the browser and to that session:
a link sent to someone else connects nothing. No Google token is stored while it waits, and no
address goes into a URL: a signed, httpOnly cookie holds an HMAC of it.

The server also holds that:

- connecting, disconnecting and adding a password need a sign-in from the last 5 minutes or the
  password (adding one has only the sign-in to go by);
- the Google account has the same address, verified, and is connected to no other account;
- the last way in can't be disconnected, and a password can't be removed.

A password reset by email ends every session with `createAuth()`. A plain better-auth app that
offers resets must set `emailAndPassword.revokeSessionsOnPasswordReset: true`.

### Adopt it

1. Upgrade. With `createAuth()` there is nothing to wire on the server. With `betterAuth()`,
   keep `account: google.account` and `plugins: [...google.plugins, nextCookies()]`.
2. Say your own rules if the app has them:

   ```ts
   // googleSignIn({ ..., signInMethods }) or createAuth({ ..., signInMethods })
   signInMethods: {
   	isRecentSignIn: (session) => Date.now() - session.createdAt.getTime() < 10 * 60_000,
   	// Your own attempt limit around the check. Throw an APIError to refuse with its message.
   	checkPassword: (userId, password) => isOwnPassword(userId, password),
   },
   ```

   A `googleSignIn()` app can also pass `passwordError`, its policy for a new password
   (default: this package's).
3. On the sign-in page, show the prompt and finish after the password:

   ```tsx
   import { signInMethodsClient } from "@kornorg/auth/client";
   import { ConnectPrompt } from "@kornorg/auth/sign-in-methods";

   <ConnectPrompt appName="Notes" errorCode={searchParams.get("error")} className="..." />

   // After a successful password sign-in (and after the two-factor code, where there is one):
   const leaving = await signInMethodsClient().finishConnecting({
   	callbackURL: next, // where they were going
   	errorCallbackURL: "/settings", // the page with the section below
   });
   if (!leaving) router.push(next);
   ```

   On the sign-up page, send someone with a waiting connection to the sign-in page:
   `usePendingSignInMethod(errorCode)` says whether there is one.
4. On the account page, add the section, styled through `classNames`:

   ```tsx
   import { SignInMethods } from "@kornorg/auth/sign-in-methods";

   <SignInMethods callbackURL="/settings" errorCode={searchParams.get("error")} classNames={...} />
   ```

   `signInMethodsClient()` has `list`, `pending`, `connect`, `disconnect` and `addPassword` for
   an app that draws its own.
5. Check the wiring in the app's suite:

   ```ts
   import { signInMethodsWiringProblems } from "@kornorg/auth/google";

   expect(signInMethodsWiringProblems(auth)).toEqual([]);
   ```

6. Check the privacy page: an account may now have both a password and Google.

## Command-line sign-in

For an app whose command-line tool is built on cli-kit. This is the server half: the CLI signs
in with OAuth 2.0 and PKCE through the browser, or with a typed code when there is none. Codes
and tokens are stored only as hashes, access tokens last an hour, and refresh tokens rotate.

```ts
// src/db/schema.ts, then generate the migration
export * from "@kornorg/auth/cli/schema";

// src/lib/cli/auth.ts
import { createCliAuth } from "@kornorg/auth/cli";

export const cli = createCliAuth({
	name: "my-app", // cli-kit's Config.Name
	db,
	requireTwoFactor: env.REQUIRE_TWO_FACTOR, // the value createAuth() gets
});

// app/api/v1/oauth/token/route.ts, and the same for revoke
export const POST = cli.token;

// any route the CLI calls
export const GET = cli.withCliBearer((request, user) => Response.json({ user }));
```

The approval page (`/cli-auth`) is the app's: require a browser session, show what
`cli.parseRequest(query)` returns, and on Approve or Cancel call
`cli.decide(session.user, { query, approve })` from a server action. `decide()` trusts the user
it is given, so give it only the session's. `listDevices(userId)` and
`signOutDevice(userId, id)` are for the settings page.

Then prove the wiring in the app's own tests:

```ts
// src/__tests__/cli-auth.test.ts
import { defineCliAuthSuite } from "@kornorg/auth/testing";

defineCliAuthSuite({
	// The app's cli, the test database its modules use, and its own routes.
	setup: async () => ({ cli, db, token, revoke, whoami: (request) => handleApiRequest(request) }),
});
```

## Run the test kit

Three suites, each a function that registers Vitest tests in the app's own run. The app's
`vi.mock()` calls stay in its own files.

```ts
// src/__tests__/auth-flows.test.ts
import { createAuth } from "@kornorg/auth";
import { createTestDb, defineAuthFlowSuite } from "@kornorg/auth/testing";
import * as schema from "@/db/schema";
import { auth } from "@/lib/auth"; // vi.mock what it imports (database, env) as needed
import { authOptions } from "@/lib/auth-options"; // the options src/lib/auth.ts passes

defineAuthFlowSuite({
	createDb: () => createTestDb({ schema, migrationsFolder: "drizzle" }),
	build: (overrides) => createAuth({ ...authOptions(), nextCookies: false, ...overrides }),
	// The object the app really runs (src/lib/auth.ts), and what it is meant to allow.
	app: { auth, policy: { signupEnabled: false, requireTwoFactor: true } },
	legalVersion: LEGAL_VERSION,
	baseURL: "http://localhost:3000",
});
```

It signs up, invites, resets, enrols two-factor, deletes an account and tries to make itself
an admin, against the app's real migrations and options, and checks that a request from
another origin is refused. With `twoFactor: false` or `accountDeletion: false`, pass the same
to the suite and it checks that those routes are absent. `build` must apply every override. Because the overrides replace the
app's own switches, `app` is what checks the policy the app actually runs with.

```ts
// src/__tests__/account-purge.test.ts
import { createTestDb, defineAccountPurgeSuite } from "@kornorg/auth/testing";
import * as schema from "@/db/schema";

defineAccountPurgeSuite({
	schema,
	explicitlyPurged: {
		support_request: "Messages from signed-out visitors carry an email, not a user id.",
	},
	// Deletes a seeded account for real: the lists alone can't show the app deletes anything.
	deletion: {
		createDb: () => createTestDb({ schema, migrationsFolder: "drizzle" }),
		seed: async (db, account) => {
			await db.insert(schema.supportRequest).values({ email: account.email, message: "Help" });
		},
		// What createAuth() gets; vi.mock its database to the one createDb made.
		deleteAccountData,
	},
});
```

It fails when a table neither cascades from `user` nor is named with a reason, so a new table
can't quietly survive an account deletion. With `deletion` it
also fails when a table still names the account afterwards, or `seed` added nothing to a table
listed as purged.

```ts
// src/__tests__/tenant-isolation.test.ts
import { allTables } from "@kornorg/auth";
import {
	callAction,
	callRoute,
	defineTenantIsolationSuite,
	discoverActions,
	discoverRoutes,
} from "@kornorg/auth/testing";

const routes = discoverRoutes(join(process.cwd(), "src", "app"));
const actions = discoverActions(join(process.cwd(), "src"), process.cwd());

defineTenantIsolationSuite({
	routes,
	actions,
	routeSpecs: ROUTE_SPECS,
	actionSpecs: ACTION_SPECS,
	tables: allTables(schema),
	expectRoutes: ["GET /api/me"],
	setup: async () => {
		// Seed a victim and an attacker, sign in as the attacker (through your vi.mock of the
		// session), and return { db, victim, attacker }.
	},
});
```

Every route and server action needs a spec: `{ public: "why" }`, or a `check` that calls it as
the attacker with the victim's ids (`callRoute`, `callAction`). The suite asserts the victim's
rows didn't change and the answer names none of the victim's ids. A `check` returns what the call
answered; one that returns nothing fails unless the spec says why in `noOutput`. A new route without a spec
fails the suite. So does a `"use server"` inside a file rather than at its top.

### Forms that post

What the server sends works before the script has loaded, and then the browser submits the
form itself. Without `method="post"` it uses GET, and the password is in the address bar.
`formPostProblems(html)` takes the server's rendering of your forms, so the app renders them
with its own `react-dom` and mocks:

```tsx
// src/__tests__/auth-forms-post.test.tsx
import { formPostProblems } from "@kornorg/auth/testing";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { AuthForm } from "@/components/auth-form";
import { ResetPasswordForm } from "@/components/reset-password-form";

vi.mock("next/navigation", () => ({
	useRouter: () => ({}),
	useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/auth-client", () => ({ authClient: {}, signIn: {}, signUp: {} }));

it.each([
	["sign-in", <AuthForm key="in" mode="sign-in" />],
	["sign-up", <AuthForm key="up" mode="sign-up" />],
	["reset-password", <ResetPasswordForm key="reset" token="made-up-token" />],
])("posts the %s form", (_, form) => {
	expect(formPostProblems(renderToStaticMarkup(form))).toEqual([]);
});
```

It returns one line for each form without `method="post"` (any case), whatever its fields, for
each `formmethod` that says otherwise, and for HTML with no form at all, so a component that
renders nothing can't pass. Render every component that takes a password or a token.

## Taking updates

1. Pin the exact version in `package.json`.
2. Dependabot opens one PR per new version. Read the Release notes (the CHANGELOG entry).
3. Merge only when the app's own tests, the three suites above included, pass. A PR that
   fails them is the package telling the app something changed; it never merges red.
4. A version that changes a table says so; generate the migration in that PR.

Versions follow semver. A security fix is a patch release, so it reaches every app as a
small PR as soon as it is published.

## Working on this package

```bash
pnpm install
pnpm check        # Biome
pnpm typecheck    # tsc --noEmit
pnpm test         # Vitest, PGlite in memory
pnpm build        # tsdown into dist/
npm pack --dry-run
```

A merge to `main` that bumps `version` in `package.json` publishes it to npm with provenance,
tags `v<version>` and creates the GitHub Release from that version's `CHANGELOG.md` section
(`.github/workflows/release.yml`). `version-guard.yml` fails a PR that changes what ships
without a bump and an entry. See [CLAUDE.md](./CLAUDE.md).

## License

MIT

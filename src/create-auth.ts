/**
 * `createAuth()`: the template's `src/lib/auth.ts` as a factory (typescript-template#167).
 * Everything the template read from its env, its database module, its legal config, its
 * email sender and Stripe is an option here, so the package reads no environment variables
 * and opens no connection of its own. Each app calls it once, with its own database.
 *
 *   export const auth = createAuth({
 *     db,
 *     secret: env.BETTER_AUTH_SECRET,
 *     // secrets: [{ version: 1, value: env.BETTER_AUTH_SECRET_NEXT }], // to rotate: README
 *     baseURL: env.NEXT_PUBLIC_APP_URL,
 *     legalVersion: LEGAL_VERSION,
 *     signupEnabled: env.NEXT_PUBLIC_SIGNUP_ENABLED,
 *     requireTwoFactor: env.REQUIRE_TWO_FACTOR,
 *     requireEmailVerification: env.NODE_ENV === "production",
 *     social: { google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET } },
 *     sendEmail,
 *     deleteAccountData: async (account) => { ... },
 *   });
 */
import { type BetterAuthOptions, type BetterAuthPlugin, betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { accountDeletion, type DeletedAccount } from "./account-deletion";
import { type PurgeTables, purgeAuthRows } from "./account-purge";
import { serverSetFields, termsEditRefusal } from "./account-rules";
import { type DatabaseSource, resolveDatabase } from "./database";
import { googleRelayRefusal } from "./google-relay";
import { hardenedAuthOptions, PASSWORD_RESET_POLICY, type SocialCredentials } from "./hardening";
import { type SignInMethodsOptions, signInMethods } from "./link-accounts";
import { type MobileOptions, mobileAuth } from "./mobile";
import { nextCookies as nextCookiesPlugin } from "./next-cookies";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH, passwordError } from "./password";
import { pluginTableRefusal } from "./plugin-tables";
import { recordAuthPolicy } from "./policy";
import { type RateLimitOptions, rateLimitRefusal } from "./rate-rules";
import * as authSchema from "./schema";
import { USER_ADDITIONAL_FIELDS } from "./user-fields";

/** An email the auth server sends: a reset-password or an email-verification link. */
export type AuthEmail = {
	kind: "reset-password" | "verify-email";
	to: string;
	subject: string;
	/** The plain-text body, with the link and how long it lasts. */
	text: string;
	/** The link itself, for an app that renders its own body. */
	url: string;
};

/** The tables `createAuth` uses. Defaults to `@kornorg/auth/schema`, which the app re-exports. */
export type AuthSchema = typeof authSchema.authTables & {
	signupInvite: typeof authSchema.signupInvite;
};

export type CreateAuthOptions<P extends BetterAuthPlugin[] = []> = {
	/** The app's Drizzle Postgres database, or a function returning it. */
	db: DatabaseSource;
	/**
	 * At least 32 random characters. Signs sessions and encrypts two-factor secrets, backup
	 * codes and OAuth tokens. With `secrets`, this is only the key that reads what was
	 * encrypted before the first rotation, and may then be any length.
	 */
	secret: string;
	/**
	 * Versioned secrets, to rotate without breaking two-factor enrolments (better-auth's
	 * `secrets`). The first entry signs and encrypts and needs at least 32 characters; the
	 * others, and `secret`, only decrypt. Rotating signs everyone out. See the README.
	 */
	secrets?: { version: number; value: string }[];
	/** The app's own URL. Its host is also the label an authenticator app shows. */
	baseURL: string;
	/**
	 * The version of the Terms and Privacy pages a person must accept at sign-up. Bump it when
	 * those pages materially change. The sign-up form must send the same value.
	 */
	legalVersion: string;
	/** Anyone may sign up. Default false: only a new install's first account, and invitations. */
	signupEnabled?: boolean;
	/**
	 * Every account needs an authenticator before it can use the app. Default true, or false
	 * with `twoFactor: false`.
	 */
	requireTwoFactor?: boolean;
	/**
	 * Offer two-factor sign-in. Default true. False mounts no `/two-factor/*` route, for an app
	 * with no two-factor pages; the tables stay, so there is no migration. An account that
	 * already has it on can't sign in at all, by any method.
	 */
	twoFactor?: boolean;
	/**
	 * Limits per client address, counted in the database. `rules` are merged over the package's
	 * own by path. `enabled: false` is for local development and end-to-end tests only.
	 */
	rateLimit?: RateLimitOptions;
	/**
	 * Refuse a password or Google sign-in until the email is verified. Default true. The
	 * template passes `env.NODE_ENV === "production"` so local development and e2e stay
	 * frictionless.
	 */
	requireEmailVerification?: boolean;
	/** Google, Apple and Microsoft, each registered only when both its id and secret are set. */
	social?: SocialCredentials;
	/** The app's own recent sign-in or password check for connecting sign-in methods. */
	signInMethods?: Pick<SignInMethodsOptions, "isRecentSignIn" | "checkPassword">;
	/** Sends the reset-password and email-verification messages. */
	sendEmail: (email: AuthEmail) => Promise<void>;
	/**
	 * Mount `POST /account/delete`. Default true. False is for an app with its own deletion flow:
	 * that flow does its own re-authentication and calls `purgeAuthRows()`.
	 */
	accountDeletion?: boolean;
	/**
	 * The app's own part of deleting an account, run before the auth rows go: cancel billing,
	 * delete rows that name the person without a foreign key to `user.id`. Throw
	 * `AccountDeletionBlockedError` with a message the person may see to stop the deletion;
	 * any other error stops it with a generic message. Nothing is deleted when it throws.
	 */
	deleteAccountData?: (account: DeletedAccount) => Promise<void>;
	/** Origins trusted on top of `baseURL`'s own. Exact origins; a bare "*" is refused. */
	trustedOrigins?: string[];
	/** An Expo app on the same backend (the template's ADR-0026). */
	mobile?: MobileOptions;
	/**
	 * More better-auth plugins, placed after this package's and before `nextCookies()`. They
	 * are for adding checks, never for undoing one of the package's.
	 */
	plugins?: P;
	/**
	 * The auth tables, when the app defines its own copies, and the tables of any `plugins`
	 * that bring their own, each under the plugin's model name (`organization`, `member`).
	 * The auth tables default to `@kornorg/auth/schema`.
	 */
	// biome-ignore lint/suspicious/noExplicitAny: `unknown` would refuse a schema typed as an interface.
	schema?: Partial<AuthSchema> & Record<string, any>;
	/** How long reset-password and email-verification links last, in seconds. Default 3600. */
	linkExpirySeconds?: number;
	/** Add better-auth's `nextCookies()` (last, as it must be). Default true. */
	nextCookies?: boolean;
	/**
	 * Passed through to better-auth (cookie prefix, secure cookies, IP headers). The flags that
	 * turn off its CSRF and origin checks or its client-address tracking are refused.
	 */
	advanced?: BetterAuthOptions["advanced"];
};

/** "1 hour", "2 hours", "30 minutes": how a link lifetime reads in an email. */
export function durationLabel(seconds: number): string {
	if (seconds % 3600 === 0) {
		const hours = seconds / 3600;
		return `${hours} hour${hours === 1 ? "" : "s"}`;
	}
	const minutes = Math.max(1, Math.round(seconds / 60));
	return `${minutes} minute${minutes === 1 ? "" : "s"}`;
}

/** The routes that set a password, and the body field each carries it in. */
const PASSWORD_FIELDS: Record<string, "password" | "newPassword"> = {
	"/sign-up/email": "password",
	"/reset-password": "newPassword",
	"/change-password": "newPassword",
	"/sign-in-methods/password": "newPassword",
};

/**
 * The full password policy on every route that sets one (defense in depth: the client form
 * can be bypassed). better-auth checks only the length natively.
 */
export function passwordPolicyRefusal(path: string | undefined, body: unknown): string | null {
	const field = path ? PASSWORD_FIELDS[path] : undefined;
	if (!field) return null;
	const pw = (body as Record<string, unknown> | undefined)?.[field];
	return typeof pw === "string" ? passwordError(pw) : null;
}

/**
 * Why these options would switch off a protection the package promises, or null. better-auth
 * accepts them silently: without the origin checks there is no CSRF protection, and without
 * client addresses its rate limiter does nothing.
 */
export function weakeningOption(
	options: Pick<CreateAuthOptions, "advanced" | "trustedOrigins">,
): string | null {
	const { advanced, trustedOrigins } = options;
	if (advanced?.disableCSRFCheck) return "`advanced.disableCSRFCheck` turns off CSRF protection";
	if (advanced?.disableOriginCheck) return "`advanced.disableOriginCheck` turns off origin checks";
	if (advanced?.ipAddress?.disableIpTracking) {
		return "`advanced.ipAddress.disableIpTracking` turns off rate limits";
	}
	if (trustedOrigins?.some((origin) => /^(\w+:\/\/)?\*+$/.test(origin.trim()))) {
		return "`trustedOrigins` can't trust every origin";
	}
	return null;
}

/** Why these options contradict each other or hold a value that can't be used, or null. */
export function optionRefusal(
	options: Pick<
		CreateAuthOptions<BetterAuthPlugin[]>,
		| "twoFactor"
		| "requireTwoFactor"
		| "rateLimit"
		| "accountDeletion"
		| "deleteAccountData"
		| "plugins"
	>,
): string | null {
	if (options.twoFactor === false) {
		if (options.requireTwoFactor === true) {
			return "`requireTwoFactor: true` needs two-factor, which `twoFactor: false` turns off";
		}
		if (options.plugins?.some((plugin) => plugin.id === "two-factor")) {
			return "`twoFactor: false` can't be used with a two-factor plugin in `plugins`";
		}
	}
	if (options.accountDeletion === false && options.deleteAccountData) {
		return "`deleteAccountData` never runs with `accountDeletion: false`, so leave one of them out";
	}
	return rateLimitRefusal(options.rateLimit);
}

/** The shortest secret that may sign and encrypt. */
const MIN_SECRET_LENGTH = 32;

/**
 * Why `createAuth()` can't use these secrets, or null. better-auth only warns about a short
 * one. Older keys are not measured: they only decrypt, and refusing one would strand what
 * it encrypted.
 */
export function secretRefusal(options: Pick<CreateAuthOptions, "secret" | "secrets">) {
	const { secret, secrets } = options;
	if (!secret) return "`secret` is required";
	if (secrets) {
		if (secrets.length === 0) return "`secrets` needs at least one entry";
		if (secrets.some((s) => !Number.isSafeInteger(s.version) || s.version < 0 || !s.value)) {
			return "each entry of `secrets` needs a `version` (0 or more) and a `value`";
		}
		if (new Set(secrets.map((s) => s.version)).size !== secrets.length) {
			return "each entry of `secrets` needs its own `version`";
		}
	}
	if ((secrets?.[0]?.value ?? secret).length < MIN_SECRET_LENGTH) {
		const which = secrets ? "the first entry of `secrets`" : "`secret`";
		return `${which} needs at least ${MIN_SECRET_LENGTH} characters (\`openssl rand -base64 32\`)`;
	}
	return null;
}

/**
 * The plugins in the order they run: ours, the app's, then `nextCookies()`. The type lists the
 * two-factor plugin and then the app's. better-auth reads the fields plugins add
 * (`$Infer.Session`) from the start of the list and stops at the first part whose length it
 * can't know, which the rest of ours is.
 */
function appPluginsFirst<
	Before extends BetterAuthPlugin,
	const App extends BetterAuthPlugin[],
	After extends BetterAuthPlugin,
>(before: Before[], app: App, after: After[]) {
	return [...before, ...app, ...after] as unknown as [
		Extract<Before, { id: "two-factor" }>,
		...App,
		...(Before | After)[],
	];
}

export { type AuthPolicy, authPolicyOf } from "./policy";

export function createAuth<const P extends BetterAuthPlugin[] = []>(options: CreateAuthOptions<P>) {
	const badSecret = secretRefusal(options);
	if (badSecret) throw new Error(`createAuth: ${badSecret}.`);
	if (!options.baseURL) throw new Error("createAuth: `baseURL` is required.");
	if (!options.legalVersion) throw new Error("createAuth: `legalVersion` is required.");
	const weakening = weakeningOption(options);
	if (weakening) throw new Error(`createAuth: ${weakening}, so it is refused.`);
	const badOption = optionRefusal(options);
	if (badOption) throw new Error(`createAuth: ${badOption}.`);
	const relay = options.social?.google?.relay;
	const badRelay = relay && googleRelayRefusal(relay);
	if (badRelay) throw new Error(`createAuth: ${badRelay}.`);

	const twoFactor = options.twoFactor ?? true;
	const requireTwoFactor = options.requireTwoFactor ?? twoFactor;
	const requireEmailVerification = options.requireEmailVerification ?? true;
	const signupEnabled = options.signupEnabled ?? false;
	const linkExpirySeconds = options.linkExpirySeconds ?? 60 * 60;
	const linkExpiryLabel = durationLabel(linkExpirySeconds);
	const tables = {
		...authSchema.authTables,
		signupInvite: authSchema.signupInvite,
		...options.schema,
	};
	const collision = pluginTableRefusal(options.plugins ?? [], tables);
	if (collision) throw new Error(`createAuth: ${collision}.`);
	const mobile = options.mobile ? mobileAuth(options.mobile) : null;

	const hardening = hardenedAuthOptions({
		database: options.db,
		legalVersion: options.legalVersion,
		signupEnabled,
		appUrl: options.baseURL,
		requireTwoFactor,
		twoFactor,
		rateLimit: options.rateLimit,
		social: options.social ?? {},
		requireEmailVerification,
		tables,
	});

	const adapterDb = (() => {
		// The drizzle adapter needs the database itself; a getter is resolved on first use.
		if (typeof options.db !== "function") return options.db;
		const get = options.db;
		return new Proxy({} as ReturnType<typeof get>, {
			get: (_target, key) => {
				const db = get() as unknown as Record<PropertyKey, unknown>;
				const value = db[key];
				return typeof value === "function"
					? (value as (...a: unknown[]) => unknown).bind(db)
					: value;
			},
		});
	})();

	const auth = betterAuth({
		database: drizzleAdapter(adapterDb, {
			provider: "pg",
			// Every table, so a plugin's own are found by their model names.
			schema: tables,
		}),
		secret: options.secret,
		...(options.secrets ? { secrets: options.secrets } : {}),
		baseURL: options.baseURL,
		// The base URL's own origin is always trusted; these add the mobile app and the app's own.
		trustedOrigins: [...(mobile?.trustedOrigins ?? []), ...(options.trustedOrigins ?? [])],
		user: {
			additionalFields: USER_ADDITIONAL_FIELDS,
		},
		emailAndPassword: {
			enabled: true,
			minPasswordLength: MIN_PASSWORD_LENGTH,
			maxPasswordLength: MAX_PASSWORD_LENGTH,
			requireEmailVerification,
			resetPasswordTokenExpiresIn: linkExpirySeconds,
			// A reset ends every session of the account (./hardening.ts).
			...PASSWORD_RESET_POLICY,
			sendResetPassword: async ({ user, url }) => {
				await options.sendEmail({
					kind: "reset-password",
					to: user.email,
					subject: "Reset your password",
					text: `Reset your password by opening this link:\n\n${url}\n\nThis link expires in ${linkExpiryLabel}. If you didn't request this, you can ignore this email.`,
					url,
				});
			},
		},
		emailVerification: {
			sendOnSignUp: true,
			// Re-send a fresh link whenever an unverified user tries to sign in, so a lost or
			// expired first email self-heals: they just attempt sign-in again. With
			// `requireEmailVerification` the sign-in is rejected with EMAIL_NOT_VERIFIED and a
			// new link goes out.
			sendOnSignIn: true,
			autoSignInAfterVerification: true,
			expiresIn: linkExpirySeconds,
			sendVerificationEmail: async ({ user, url }) => {
				await options.sendEmail({
					kind: "verify-email",
					to: user.email,
					subject: "Verify your email",
					text: `Confirm your email address by opening this link:\n\n${url}\n\nThis link expires in ${linkExpiryLabel}.`,
					url,
				});
			},
		},
		// Sign-up switch, invitations, social sign-up consent, account linking and database
		// rate limits: ./hardening.ts (typescript-template#161).
		socialProviders: hardening.socialProviders,
		account: hardening.account,
		databaseHooks: hardening.databaseHooks,
		rateLimit: hardening.rateLimit,
		...(options.advanced ? { advanced: options.advanced } : {}),
		hooks: {
			before: createAuthMiddleware(async (ctx) => {
				const refusal =
					passwordPolicyRefusal(ctx.path, ctx.body) ?? termsEditRefusal(ctx.path, ctx.body);
				if (refusal) throw new APIError("BAD_REQUEST", { message: refusal });
				// The Terms consent and the sign-up switch are checked by the gates in
				// hardening.ts, for the email form and for social sign-ups alike.
				// Merged over the request's body (./account-rules.ts).
				const set = serverSetFields(ctx.path);
				if (set) return { context: { body: set } };
			}),
		},
		plugins: appPluginsFirst(
			[
				...hardening.plugins,
				// Connecting and disconnecting sign-in methods (./link-accounts.ts). After the
				// relay, which it wraps.
				signInMethods(options.signInMethods),
				// Settings, Security, Delete account (ADR-0031): the app's data first, then every auth row.
				...(options.accountDeletion === false
					? []
					: [
							accountDeletion({
								deleteAccountData: async (account) => {
									await options.deleteAccountData?.(account);
									await purgeAuthRows(resolveDatabase(options.db), account, tables as PurgeTables);
								},
							}),
						]),
				...(mobile?.plugins ?? []),
			],
			(options.plugins ?? []) as P,
			// nextCookies() makes Set-Cookie headers from server actions stick (App Router). It
			// must stay the last plugin.
			options.nextCookies === false ? [] : [nextCookiesPlugin()],
		),
	});

	recordAuthPolicy(auth, { requireTwoFactor, signupEnabled });
	return auth;
}

export type Auth = ReturnType<typeof createAuth>;

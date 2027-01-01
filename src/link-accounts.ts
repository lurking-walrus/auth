/**
 * Connecting Google (or another provider) to an account that already exists, as a better-auth
 * plugin, so `createAuth()` and `googleSignIn()` run the same rules.
 *
 * Which accounts connect is decided in two places:
 *
 *  - better-auth's own sign-in links automatically only when the provider and the account both
 *    have a verified email (`ACCOUNT_HARDENING`). An email address alone never links.
 *  - Otherwise the callback answers `account_not_linked`. If Google vouched for the address,
 *    this plugin leaves a signed, httpOnly cookie for ten minutes in that browser. The sign-in
 *    page shows its prompt only with that cookie, and after the password sign-in the link is
 *    started from the owner's own session, through better-auth's `/link-social`, whose state
 *    is bound to the browser by a cookie and to the session that started it.
 *
 * No token of the provider's is kept for a link that hasn't happened, and no address is put in
 * a URL: the cookie holds an HMAC of it.
 *
 * On top of better-auth: connecting, disconnecting and adding a password need a recent sign-in
 * or the password (better-auth lets any session, however old, link), a password can't be
 * removed, and the last way in can't be disconnected.
 */
import { createHmac } from "node:crypto";
import type { BetterAuthPlugin } from "better-auth";
import {
	APIError,
	createAuthEndpoint,
	createAuthMiddleware,
	getOAuthState,
	getSessionFromCtx,
	sensitiveSessionMiddleware,
} from "better-auth/api";
import { expireCookie } from "better-auth/cookies";
import { z } from "zod/v4";
import { sessionIsFresh } from "./account-deletion-rules";
import { passwordError as defaultPasswordError } from "./password";
import {
	SIGN_IN_METHOD_ERROR,
	SIGN_IN_METHOD_MESSAGE,
	SIGN_IN_METHODS_PATH,
} from "./sign-in-methods-rules";

/** The cookie that says this browser just proved it holds a matching Google account. */
export const PENDING_LINK_COOKIE = "pending_link";
export const PENDING_LINK_SECONDS = 600;

/** What an app may say about its own rules. All optional. */
export type SignInMethodsOptions = {
	/**
	 * Whether this session began recently enough to change how the account signs in without
	 * the password. Default: within the last 5 minutes.
	 */
	isRecentSignIn?: (session: {
		id: string;
		userId: string;
		createdAt: Date;
	}) => boolean | Promise<boolean>;
	/**
	 * Whether this is the account's password, for an app with its own attempt limit. Throw an
	 * `APIError` to refuse with that message. Default: better-auth's verifier.
	 */
	checkPassword?: (userId: string, password: string) => Promise<boolean>;
	/** Why a new password is refused, or null. Default: this package's policy. */
	passwordError?: (password: string) => string | null;
};

type Refusal = keyof typeof SIGN_IN_METHOD_MESSAGE;

function refuse(code: Refusal, status: "BAD_REQUEST" | "FORBIDDEN" = "BAD_REQUEST"): never {
	throw new APIError(status, { code, message: SIGN_IN_METHOD_MESSAGE[code] });
}

// biome-ignore lint/suspicious/noExplicitAny: better-auth's endpoint context, as hooks get it.
type Ctx = any;

type Linked = { id: string; providerId: string; password?: string | null };
type SessionData = {
	session: { id: string; userId: string; createdAt: Date | string };
	user: { id: string; email: string };
};

function emailMark(secret: string, email: string): string {
	return createHmac("sha256", secret).update(`pending-link:${email.toLowerCase()}`).digest("hex");
}

function redirectTarget(returned: unknown): string {
	const headers = (returned as { headers?: unknown } | null | undefined)?.headers;
	if (headers instanceof Headers) return headers.get("location") ?? "";
	const value = (headers as Record<string, unknown> | undefined)?.location;
	return typeof value === "string" ? value : "";
}

function pendingCookie(ctx: Ctx) {
	return ctx.context.createAuthCookie(PENDING_LINK_COOKIE, { maxAge: PENDING_LINK_SECONDS });
}

async function readPending(ctx: Ctx) {
	const value: string | false | null = await ctx.getSignedCookie(
		pendingCookie(ctx).name,
		ctx.context.secret,
	);
	if (!value) return null;
	const [provider, expires, password, mark] = value.split(".");
	if (!provider || !mark || !(Number(expires) > Date.now())) return null;
	return { provider, hasPassword: password === "1", mark };
}

export function signInMethods(options: SignInMethodsOptions = {}) {
	const passwordError = options.passwordError ?? defaultPasswordError;
	// What the provider said about the address, kept for the length of one callback request.
	const vouched = new WeakMap<object, { provider: string; email: string }>();

	const linked = async (ctx: Ctx, userId: string): Promise<Linked[]> =>
		ctx.context.internalAdapter.findAccounts(userId);
	const passwordOf = (accounts: Linked[]) =>
		accounts.find((a) => a.providerId === "credential" && a.password)?.password ?? null;
	const providerIds = (ctx: Ctx): string[] =>
		ctx.context.socialProviders.map((p: { id: string }) => p.id);
	/** The ways this account can still sign in: a password, and providers that are set up. */
	const waysIn = (ctx: Ctx, accounts: Linked[]) => {
		const providers = providerIds(ctx);
		const social = accounts.filter((a) => providers.includes(a.providerId));
		const password = passwordOf(accounts) && ctx.context.options.emailAndPassword?.enabled;
		return social.length + (password ? 1 : 0);
	};

	const isRecent = async (data: SessionData) => {
		const createdAt = new Date(data.session.createdAt);
		if (options.isRecentSignIn) {
			const { id, userId } = data.session;
			return (await options.isRecentSignIn({ id, userId, createdAt })) === true;
		}
		return sessionIsFresh(Date.now() - createdAt.getTime());
	};

	/** A recent sign-in, or the account's password. */
	const requireOwner = async (ctx: Ctx, data: SessionData, password: unknown) => {
		if (await isRecent(data)) return;
		const hash = passwordOf(await linked(ctx, data.user.id));
		if (!hash || typeof password !== "string" || !password || password.length > 1024) {
			refuse(SIGN_IN_METHOD_ERROR.reauthRequired, "FORBIDDEN");
		}
		const ok = options.checkPassword
			? await options.checkPassword(data.user.id, password)
			: await ctx.context.password.verify({ hash, password });
		if (ok !== true) refuse(SIGN_IN_METHOD_ERROR.invalidPassword, "FORBIDDEN");
	};

	const requireRemovable = (ctx: Ctx, accounts: Linked[], target: Linked) => {
		if (target.providerId === "credential") refuse(SIGN_IN_METHOD_ERROR.passwordStays);
		const rest = accounts.filter((a) => a.id !== target.id);
		if (waysIn(ctx, rest) === 0) refuse(SIGN_IN_METHOD_ERROR.lastMethod);
	};

	const session = (ctx: Ctx) => ctx.context.session as SessionData;

	return {
		id: "sign-in-methods" as const,
		init: (ctx) => ({
			context: {
				socialProviders: ctx.socialProviders.map((provider) => ({
					...provider,
					getUserInfo: async (tokens: Parameters<typeof provider.getUserInfo>[0]) => {
						const info = await provider.getUserInfo(tokens);
						const state = await getOAuthState().catch(() => null);
						const email = info?.user?.email;
						if (state && email && info?.user.emailVerified === true) {
							vouched.set(state, { provider: provider.id, email });
						}
						return info;
					},
					// An empty `prompt` in a link request means "none of the configured one":
					// the person approved this provider moments ago, so don't ask again.
					createAuthorizationURL: async (
						data: Parameters<typeof provider.createAuthorizationURL>[0],
					) => {
						const url = await provider.createAuthorizationURL(data);
						if (url && data.additionalParams?.prompt === "") url.searchParams.delete("prompt");
						return url;
					},
				})),
			},
		}),
		hooks: {
			before: [
				{
					matcher: (ctx) => ctx.path === "/link-social" || ctx.path === "/unlink-account",
					handler: createAuthMiddleware(async (ctx) => {
						const data = (await getSessionFromCtx(ctx, {
							disableCookieCache: true,
						})) as SessionData | null;
						// The endpoint itself refuses a request with no session.
						if (!data) return;
						const body = ctx.body as { password?: unknown; accountId?: unknown } | undefined;
						await requireOwner(ctx, data, body?.password);
						if (ctx.path !== "/unlink-account") return;
						const accounts = await linked(ctx, data.user.id);
						const target = accounts.find((a) => a.id === body?.accountId);
						if (target) requireRemovable(ctx, accounts, target);
					}),
				},
			],
			after: [
				{
					matcher: (ctx) => ctx.path === "/callback/:id",
					handler: createAuthMiddleware(async (ctx) => {
						const location = redirectTarget(ctx.context.returned);
						if (!/[?&]error=account_not_linked(&|#|$)/.test(location)) return;
						const state = await getOAuthState();
						const said = state ? vouched.get(state) : undefined;
						if (!said) return;
						const found = await ctx.context.internalAdapter.findUserByEmail(
							said.email.toLowerCase(),
							{ includeAccounts: true },
						);
						if (!found) return;
						const value = [
							said.provider,
							Date.now() + PENDING_LINK_SECONDS * 1000,
							passwordOf(found.accounts as Linked[]) ? 1 : 0,
							emailMark(ctx.context.secret, said.email),
						].join(".");
						const cookie = pendingCookie(ctx);
						await ctx.setSignedCookie(cookie.name, value, ctx.context.secret, cookie.attributes);
					}),
				},
			],
		},
		endpoints: {
			listSignInMethods: createAuthEndpoint(
				SIGN_IN_METHODS_PATH,
				{ method: "GET", use: [sensitiveSessionMiddleware] },
				async (ctx) => {
					const data = session(ctx);
					const accounts = await linked(ctx, data.user.id);
					const providers = providerIds(ctx);
					return ctx.json({
						hasPassword: Boolean(passwordOf(accounts)),
						recentSignIn: await isRecent(data),
						providers: providers.map((id) => {
							const account = accounts.find((a) => a.providerId === id);
							return {
								id,
								connected: Boolean(account),
								removable:
									Boolean(account) &&
									waysIn(
										ctx,
										accounts.filter((a) => a !== account),
									) > 0,
							};
						}),
					});
				},
			),
			pendingSignInMethod: createAuthEndpoint(
				`${SIGN_IN_METHODS_PATH}/pending`,
				{ method: "GET" },
				async (ctx) => {
					const pending = await readPending(ctx);
					return ctx.json(
						pending
							? { provider: pending.provider, hasPassword: pending.hasPassword }
							: { provider: null, hasPassword: false },
					);
				},
			),
			finishSignInMethod: createAuthEndpoint(
				`${SIGN_IN_METHODS_PATH}/pending/finish`,
				{ method: "POST", body: z.object({}).optional(), use: [sensitiveSessionMiddleware] },
				async (ctx) => {
					const data = session(ctx);
					const pending = await readPending(ctx);
					// One use, whoever signed in.
					if (pending) expireCookie(ctx, pendingCookie(ctx));
					if (!pending || pending.mark !== emailMark(ctx.context.secret, data.user.email)) {
						return ctx.json({ provider: null as string | null });
					}
					const accounts = await linked(ctx, data.user.id);
					const done = accounts.some((a) => a.providerId === pending.provider);
					return ctx.json({ provider: done ? null : (pending.provider as string | null) });
				},
			),
			disconnectSignInMethod: createAuthEndpoint(
				`${SIGN_IN_METHODS_PATH}/disconnect`,
				{
					method: "POST",
					body: z.object({
						provider: z.string().max(64),
						password: z.string().max(1024).optional(),
					}),
					use: [sensitiveSessionMiddleware],
				},
				async (ctx) => {
					const data = session(ctx);
					await requireOwner(ctx, data, ctx.body.password);
					const accounts = await linked(ctx, data.user.id);
					const targets = accounts.filter((a) => a.providerId === ctx.body.provider);
					const [first] = targets;
					if (!first) refuse(SIGN_IN_METHOD_ERROR.notConnected);
					requireRemovable(
						ctx,
						accounts.filter((a) => a === first || !targets.includes(a)),
						first,
					);
					for (const target of targets) {
						await ctx.context.internalAdapter.deleteAccount(target.id);
					}
					return ctx.json({ status: true });
				},
			),
			addPassword: createAuthEndpoint(
				`${SIGN_IN_METHODS_PATH}/password`,
				{
					method: "POST",
					body: z.object({ newPassword: z.string().max(1024) }),
					use: [sensitiveSessionMiddleware],
				},
				async (ctx) => {
					const data = session(ctx);
					if (!ctx.context.options.emailAndPassword?.enabled) {
						throw new APIError("BAD_REQUEST", { message: "Passwords aren't offered here." });
					}
					const accounts = await linked(ctx, data.user.id);
					if (passwordOf(accounts)) refuse(SIGN_IN_METHOD_ERROR.passwordAlreadySet);
					await requireOwner(ctx, data, undefined);
					const { newPassword } = ctx.body;
					const { minPasswordLength, maxPasswordLength } = ctx.context.password.config;
					const problem =
						passwordError(newPassword) ??
						(newPassword.length < minPasswordLength
							? `Use at least ${minPasswordLength} characters.`
							: newPassword.length > maxPasswordLength
								? `Use at most ${maxPasswordLength} characters.`
								: null);
					if (problem) {
						throw new APIError("BAD_REQUEST", {
							code: SIGN_IN_METHOD_ERROR.passwordRefused,
							message: problem,
						});
					}
					const password = await ctx.context.password.hash(newPassword);
					const empty = accounts.find((a) => a.providerId === "credential");
					if (empty) await ctx.context.internalAdapter.updateAccount(empty.id, { password });
					else {
						await ctx.context.internalAdapter.linkAccount({
							userId: data.user.id,
							providerId: "credential",
							accountId: data.user.id,
							password,
						});
					}
					return ctx.json({ status: true });
				},
			),
		},
		rateLimit: [
			// Each of these takes a password.
			{
				pathMatcher: (path) =>
					path === "/link-social" ||
					path === "/unlink-account" ||
					path === `${SIGN_IN_METHODS_PATH}/disconnect` ||
					path === `${SIGN_IN_METHODS_PATH}/password`,
				window: 60,
				max: 10,
			},
			// Only reads the signed-in person's own list. Without its own rule it would fall under
			// better-auth's guess limit for every path starting `/sign-in` (3 per 10 s), and a few
			// reloads of the account page would be refused.
			{ pathMatcher: (path) => path === SIGN_IN_METHODS_PATH, window: 60, max: 30 },
		],
	} satisfies BetterAuthPlugin;
}

/**
 * What an app's auth object has set that would undo these rules; empty when it is wired
 * right. For the app's own suite: `expect(signInMethodsWiringProblems(auth)).toEqual([])`.
 */
export function signInMethodsWiringProblems(auth: unknown): string[] {
	const options = (auth as { options?: Record<string, Ctx> }).options ?? {};
	const problems: string[] = [];
	const plugins: { id: string }[] = options.plugins ?? [];
	if (!plugins.some((p) => p.id === "sign-in-methods")) {
		problems.push("the sign-in-methods plugin is missing: spread `google.plugins` into `plugins`");
	}
	const linking = options.account?.accountLinking;
	if (linking?.requireLocalEmailVerified !== true) {
		problems.push("`accountLinking.requireLocalEmailVerified` must be true: use `google.account`");
	}
	if (linking?.allowDifferentEmails === true) problems.push("`allowDifferentEmails` must be off");
	if (linking?.trustedProviders?.length !== 0) problems.push("`trustedProviders` must be empty");
	if (linking?.allowUnlinkingAll === true) problems.push("`allowUnlinkingAll` must be off");
	const password = options.emailAndPassword;
	if (password?.sendResetPassword && password.revokeSessionsOnPasswordReset !== true) {
		problems.push("a password reset must end sessions: set `revokeSessionsOnPasswordReset: true`");
	}
	return problems;
}

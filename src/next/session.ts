/**
 * Session helpers for Next.js pages, server actions and JSON routes, built over one auth
 * instance (the template's src/lib/auth/session.ts and api-session.ts as a factory):
 *
 *   // src/lib/auth/session.ts
 *   export const { getSession, requireUser, requireRole, withApiSession } =
 *     createAuthHelpers({ auth });
 *
 * Whether two-factor is required is read from the instance `createAuth()` built, so the
 * helpers and the server can't disagree about it.
 */
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { TWO_FACTOR_REQUIRED_ERROR, TWO_FACTOR_SETUP_PATH } from "../api-contract";
import { authPolicyOf } from "../policy";
import { hasRole, type Role } from "../roles";
import { safeNextPath } from "../two-factor-page";
import { needsTwoFactorSetup, twoFactorIsOn } from "../two-factor-policy";

/** What the helpers need from an auth instance: `createAuth()`'s return value fits. */
export type AuthLike = {
	api: {
		getSession: (context: {
			headers: Headers;
			query?: { disableRefresh?: boolean };
		}) => Promise<unknown>;
	};
	$Infer: { Session: { user: object; session: object } };
};

export type SessionOf<A extends AuthLike> = A["$Infer"]["Session"];

export type AuthHelpersOptions<A extends AuthLike> = {
	auth: A;
	/**
	 * Overrides what the instance says (an instance `createAuth()` didn't build is treated as
	 * requiring two-factor). Mostly for tests; a function is read on every call.
	 */
	requireTwoFactor?: boolean | (() => boolean);
	/** Where a signed-out visitor is sent, with `?next=`. Default "/sign-in". */
	signInPath?: string;
	/** Where a page sends someone back to when it names no `next`. Default "/dashboard". */
	defaultNext?: string;
	/** Where an account without an authenticator sets one up. Default "/two-factor/setup". */
	twoFactorSetupPath?: string;
};

export function createAuthHelpers<A extends AuthLike>(options: AuthHelpersOptions<A>) {
	type Session = SessionOf<A>;
	type User = Session["user"];
	const { auth } = options;
	const signInPath = options.signInPath ?? "/sign-in";
	const defaultNext = options.defaultNext ?? "/dashboard";
	const setupPath = options.twoFactorSetupPath ?? TWO_FACTOR_SETUP_PATH;

	function twoFactorRequired(): boolean {
		const override = options.requireTwoFactor;
		if (typeof override === "function") return override() === true;
		if (typeof override === "boolean") return override;
		return authPolicyOf(auth)?.requireTwoFactor ?? true;
	}

	function signInHref(next: string): string {
		return `${signInPath}?next=${encodeURIComponent(next)}`;
	}

	/** Where a signed-in user without an authenticator goes first, coming back to `next`. */
	function twoFactorSetupHref(next: string): string {
		return `${setupPath}?next=${encodeURIComponent(next)}`;
	}

	/** Read the current session (or null) inside a Server Component or server action. */
	async function getSession(): Promise<Session | null> {
		return (await auth.api.getSession({ headers: await headers() })) as Session | null;
	}

	/**
	 * Require an authenticated user; redirect to sign-in otherwise. This is the real
	 * enforcement point: a middleware or proxy redirect is only an optimistic cookie check.
	 * Call this in every protected page and action so auth can't be forgotten.
	 *
	 * With two-factor required (the default, ADR-0030), a user without an authenticator is
	 * sent to set one up first and then comes back to `next` (pass the page's own path).
	 */
	async function requireUser(opts: { next?: string } = {}): Promise<User> {
		const session = await getSession();
		const next = opts.next ?? defaultNext;
		if (!session?.user) redirect(signInHref(next));
		if (needsTwoFactorSetup(session.user, twoFactorRequired())) {
			redirect(twoFactorSetupHref(next));
		}
		return session.user;
	}

	/**
	 * Require a signed-in user with `role` (ADR-0031), for pages that only some people may
	 * open. Everyone else gets a 404, so the page's existence isn't revealed. Signed-out
	 * visitors and accounts without two-factor go through `requireUser()` first.
	 */
	async function requireRole(role: Role, opts: { next?: string } = {}): Promise<User> {
		const user = await requireUser(opts);
		if (!hasRole(user, role)) notFound();
		return user;
	}

	/**
	 * For the two-factor setup page, which `requireUser()` sends an account to: it needs a
	 * signed-in user but not a second factor (`requireUser()` would send it here again).
	 * Signed out, it goes to sign-in and comes back; with two-factor already on, it goes on to
	 * `next`. `next` is reduced to a same-origin path.
	 */
	async function requireTwoFactorSetupUser(opts: { next?: string | null } = {}) {
		const next = safeNextPath(opts.next, defaultNext);
		const session = await getSession();
		if (!session?.user) redirect(signInHref(twoFactorSetupHref(next)));
		if (twoFactorIsOn(session.user)) redirect(next);
		return { user: session.user as User, next, required: twoFactorRequired() };
	}

	/**
	 * For the "enter your code" page after a password or social sign-in: already through (a
	 * second tab, the back button) means nothing is left to verify, so it goes on to `next`.
	 */
	async function redirectIfSignedIn(next: string | null | undefined): Promise<string> {
		const target = safeNextPath(next, defaultNext);
		if (await getSession()) redirect(target);
		return target;
	}

	/**
	 * Session gate for JSON API routes, the counterpart of `requireUser()` (which redirects,
	 * so it only suits pages and server actions). Answers 401 without a valid session and
	 * marks every response as uncacheable, since it is per user. With two-factor required, a
	 * user without an authenticator gets 403 `{ "error": "two_factor_required" }` instead, so
	 * a client can say what to do.
	 *
	 * The session comes from the request's Cookie header, which both browsers and the mobile
	 * app send.
	 *
	 * Use it for reads. better-auth's CSRF protection covers only /api/auth/*, so a route that
	 * changes state must also verify the request's origin itself.
	 *
	 *   export const GET = withApiSession((_request, { user }) => Response.json(…));
	 */
	function withApiSession<Args extends unknown[]>(
		handler: (request: Request, session: Session, ...args: Args) => Response | Promise<Response>,
	) {
		return async (request: Request, ...args: Args): Promise<Response> => {
			const session = (await auth.api.getSession({
				headers: request.headers,
				// Leave expiry refresh to /api/auth/get-session, where the client stores the
				// renewed cookie. The mobile app ignores Set-Cookie from other routes, so
				// refreshing here would leave its stored expiry stale.
				query: { disableRefresh: true },
			})) as Session | null;
			const response = !session
				? Response.json({ error: "Unauthorized" }, { status: 401 })
				: needsTwoFactorSetup(session.user, twoFactorRequired())
					? Response.json({ error: TWO_FACTOR_REQUIRED_ERROR }, { status: 403 })
					: await handler(request, session, ...args);
			// Copied because some responses (redirects, passed-through `fetch` results) have
			// immutable headers.
			const responseHeaders = new Headers(response.headers);
			responseHeaders.set("Cache-Control", "private, no-store");
			return new Response(response.body, {
				status: response.status,
				statusText: response.statusText,
				headers: responseHeaders,
			});
		};
	}

	return {
		getSession,
		requireUser,
		requireRole,
		requireTwoFactorSetupUser,
		redirectIfSignedIn,
		withApiSession,
		twoFactorSetupHref,
		twoFactorRequired,
	};
}

export type AuthHelpers<A extends AuthLike> = ReturnType<typeof createAuthHelpers<A>>;

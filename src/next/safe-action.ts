/**
 * The template's next-safe-action clients (src/lib/safe-action.ts) as a factory over the
 * session helpers:
 *
 *   export const { actionClient, authActionClient, adminActionClient } =
 *     createActionClients(helpers);
 */
import { createSafeActionClient } from "next-safe-action";
import { hasRole, ROLE_REQUIRED_MESSAGE } from "../roles";
import { needsTwoFactorSetup, TWO_FACTOR_REQUIRED_MESSAGE } from "../two-factor-policy";

export const SIGNED_OUT_MESSAGE = "You must be signed in to do that.";

type SessionSource<U extends object> = {
	getSession: () => Promise<{ user: U } | null>;
	twoFactorRequired: () => boolean;
};

export function createActionClients<U extends object>(
	helpers: SessionSource<U>,
	options: { base?: ReturnType<typeof createSafeActionClient> } = {},
) {
	const actionClient = options.base ?? createSafeActionClient();

	/**
	 * Action client that requires an authenticated user. The session's user is available as
	 * `ctx.user` inside the action. Throws (surfaced as the action's error) rather than
	 * redirecting, so callers can show an inline message. Refuses a user who still has to set
	 * up two-factor sign-in (ADR-0030).
	 */
	const authActionClient = actionClient.use(async ({ next }) => {
		const session = await helpers.getSession();
		if (!session?.user) throw new Error(SIGNED_OUT_MESSAGE);
		if (needsTwoFactorSetup(session.user, helpers.twoFactorRequired())) {
			throw new Error(TWO_FACTOR_REQUIRED_MESSAGE);
		}
		return next({ ctx: { user: session.user } });
	});

	/**
	 * Action client for admins only (ADR-0031): `authActionClient` plus a role check. The
	 * role is read from the session, which reads the `user.role` column on every request.
	 */
	const adminActionClient = authActionClient.use(async ({ next, ctx }) => {
		if (!hasRole(ctx.user, "admin")) throw new Error(ROLE_REQUIRED_MESSAGE);
		return next({ ctx });
	});

	return { actionClient, authActionClient, adminActionClient };
}

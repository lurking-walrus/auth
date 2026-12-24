/**
 * The decisions an auth instance was built with, recorded on it by `createAuth()` and read by
 * `@kornorg/auth/next`, so the session helpers and the server can't disagree about whether
 * two-factor is required. Kept apart from create-auth.ts so the Next.js helpers don't load
 * the server setup to read one flag.
 */
export type AuthPolicy = { requireTwoFactor: boolean; signupEnabled: boolean };

const POLICY = Symbol.for("@kornorg/auth/policy");

/** Marks `auth` with the policy it was built with. Not enumerable, and not writable. */
export function recordAuthPolicy(auth: object, policy: AuthPolicy): void {
	Object.defineProperty(auth, POLICY, { value: Object.freeze({ ...policy }), enumerable: false });
}

/** The policy `createAuth` recorded on an instance, or null for one it didn't build. */
export function authPolicyOf(auth: unknown): AuthPolicy | null {
	if (!auth || typeof auth !== "object") return null;
	const policy = (auth as { [POLICY]?: AuthPolicy })[POLICY];
	return policy ?? null;
}

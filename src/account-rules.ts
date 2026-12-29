/**
 * What the server keeps about a person's own account, whatever the request says
 * (`createAuth()` applies these to every auth endpoint):
 *
 *  - when the Terms were accepted is recorded by the server at sign-up;
 *  - which Terms were accepted, and when, can't be changed through /update-user;
 *  - a password change signs out the account's other sessions, as a reset does.
 *
 * The two fields stay `input: true` in ./user-fields.ts: with `input: false` better-auth
 * refuses a sign-up that sends them, which the sign-up gate requires and apps already do.
 * Code that writes the `user` row itself is not affected.
 */

const TERMS_FIELDS = ["legalAcceptedVersion", "legalAcceptedAt"] as const;

export const TERMS_EDIT_MESSAGE = "The Terms acceptance can't be changed here.";

/** Why this request is refused, or null. */
export function termsEditRefusal(path: string | undefined, body: unknown): string | null {
	if (path !== "/update-user") return null;
	const sent = body as Record<string, unknown> | undefined;
	return TERMS_FIELDS.some((field) => sent?.[field] !== undefined) ? TERMS_EDIT_MESSAGE : null;
}

/** The body fields the server sets itself on this route, over whatever was sent, or null. */
export function serverSetFields(path: string | undefined) {
	if (path === "/sign-up/email") return { legalAcceptedAt: new Date() };
	if (path === "/change-password") return { revokeOtherSessions: true };
	return null;
}

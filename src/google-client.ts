/**
 * What a sign-in or sign-up page needs for Google, with no server imports: the body a sign-up
 * sends, and what to say when Google sign-in comes back with an error.
 */
import { TWO_FACTOR_UNAVAILABLE_ERROR, TWO_FACTOR_UNAVAILABLE_MESSAGE } from "./api-contract";

/** The `authClient.signIn.social()` body for creating an account with Google. */
export function googleSignUpBody(input: {
	/** The Terms version the page showed, after the person ticked its checkbox. */
	legalVersion: string;
	/** While sign-up is closed: the person's invitation code. */
	inviteCode?: string;
	/** Where to go once signed in. */
	callbackURL: string;
	/** Where Google's answer lands when it fails, with `?error=<code>`. */
	errorCallbackURL: string;
}) {
	return {
		provider: "google" as const,
		requestSignUp: true,
		additionalData: {
			legalAcceptedVersion: input.legalVersion,
			...(input.inviteCode ? { inviteCode: input.inviteCode } : {}),
		},
		callbackURL: input.callbackURL,
		errorCallbackURL: input.errorCallbackURL,
	};
}

const STARTED_OVER = "That Google sign-in expired or started somewhere else. Try again.";

const MESSAGES: Record<string, string> = {
	signup_disabled: "No account uses that Google address yet. Create one on the sign-up page.",
	account_not_linked:
		"An account already uses that email address. Sign in the way you did before, then connect Google from your account settings.",
	email_not_verified:
		"That email address isn't verified yet. Open the verification link sent to it, then try again.",
	terms_not_accepted:
		"The Terms changed while you were signing up. Reload the page, accept them and try again.",
	invite_refused:
		"That invitation can't be used. It may have expired, been used already, or been issued to a different email address.",
	access_denied: "Google sign-in was cancelled.",
	state_mismatch: STARTED_OVER,
	state_not_found: STARTED_OVER,
	email_not_found: "Google didn't share an email address, so you can't sign in with that account.",
	email_does_not_match: "That Google account uses a different email address from this account.",
	"email_doesn't_match": "That Google account uses a different email address from this account.",
	unable_to_link_account: "Google couldn't be connected. Try again.",
	account_already_linked_to_different_user:
		"That Google account is already connected to another account.",
	[TWO_FACTOR_UNAVAILABLE_ERROR]: TWO_FACTOR_UNAVAILABLE_MESSAGE,
};

/** The message for an `?error=` code on the error page, or null when there is none. */
export function socialErrorMessage(code: string | null | undefined): string | null {
	if (!code) return null;
	return Object.hasOwn(MESSAGES, code)
		? (MESSAGES[code] as string)
		: "Google sign-in didn't work. Try again.";
}

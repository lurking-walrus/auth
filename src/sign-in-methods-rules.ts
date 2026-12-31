/**
 * The names and messages the server and the browser share for connecting sign-in methods.
 * No server imports: `./client` re-exports from here.
 */
export const SIGN_IN_METHODS_PATH = "/sign-in-methods";

/** The `code` of each refusal from the server. */
export const SIGN_IN_METHOD_ERROR = {
	reauthRequired: "REAUTH_REQUIRED",
	invalidPassword: "INVALID_PASSWORD",
	lastMethod: "LAST_SIGN_IN_METHOD",
	passwordStays: "PASSWORD_CANNOT_BE_REMOVED",
	passwordAlreadySet: "PASSWORD_ALREADY_SET",
	passwordRefused: "PASSWORD_REFUSED",
	notConnected: "SIGN_IN_METHOD_NOT_CONNECTED",
} as const;

export const SIGN_IN_METHOD_MESSAGE = {
	[SIGN_IN_METHOD_ERROR.reauthRequired]:
		"For your security, enter your password, or sign out and sign in again, then retry.",
	[SIGN_IN_METHOD_ERROR.invalidPassword]: "That password isn't right.",
	[SIGN_IN_METHOD_ERROR.lastMethod]:
		"That is the only way to sign in to this account. Add another way first.",
	[SIGN_IN_METHOD_ERROR.passwordStays]: "A password can't be removed.",
	[SIGN_IN_METHOD_ERROR.passwordAlreadySet]: "This account already has a password.",
	[SIGN_IN_METHOD_ERROR.notConnected]: "That sign-in method isn't connected.",
} as const;

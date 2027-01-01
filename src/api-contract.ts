/**
 * What a client (a browser page, the mobile app) reads back from the server while an account
 * still has to set up two-factor sign-in (ADR-0030). From the template's `shared/src/api.ts`.
 */

/** A session route's 403 body: `{ "error": "two_factor_required" }`. */
export const TWO_FACTOR_REQUIRED_ERROR = "two_factor_required";

/** The page where an account sets up its authenticator. */
export const TWO_FACTOR_SETUP_PATH = "/two-factor/setup";

/** The error code and message for a sign-in that `createAuth({ twoFactor: false })` refuses. */
export const TWO_FACTOR_UNAVAILABLE_ERROR = "TWO_FACTOR_UNAVAILABLE";
export const TWO_FACTOR_UNAVAILABLE_MESSAGE =
	"This account has two-factor sign-in turned on, and this app can't ask for your code, so it can't sign you in. Contact support.";

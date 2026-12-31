/**
 * `@kornorg/auth/client`: the rules a browser form needs, with no server imports (no
 * better-auth server code, no node:crypto, no database), so a sign-up or settings form can
 * check exactly what the server will check. Everything here is also exported from
 * `@kornorg/auth`.
 */
export {
	ACCOUNT_DELETION_PATH,
	type AccountDeletionFacts,
	type AccountDeletionRequest,
	DELETE_CONFIRMATION_WORD,
	type DeletionRefusal,
	deletionRequestRefusal,
	REAUTH_FRESH_SECONDS,
	sessionIsFresh,
} from "./account-deletion-rules";
export { TWO_FACTOR_REQUIRED_ERROR, TWO_FACTOR_SETUP_PATH } from "./api-contract";
export { googleSignUpBody, socialErrorMessage } from "./google-client";
export {
	MAX_PASSWORD_LENGTH,
	MIN_PASSWORD_LENGTH,
	passwordError,
	passwordScore,
	REQUIRE_COMPOSITION,
	STRENGTH_LABELS,
} from "./password";
export { passwordSchema, type SignUpInput, signUpSchema } from "./password-schema";
export { hasRole, isRole, ROLE_REQUIRED_MESSAGE, ROLES, type Role, roleOf } from "./roles";
export {
	type PendingSignInMethod,
	type SignInMethodResult,
	type SignInMethods,
	type SignInMethodsClientOptions,
	signInMethodsClient,
} from "./sign-in-methods-client";
export {
	SIGN_IN_METHOD_ERROR,
	SIGN_IN_METHOD_MESSAGE,
	SIGN_IN_METHODS_PATH,
} from "./sign-in-methods-rules";
export {
	ALPHABET as INVITE_CODE_ALPHABET,
	CODE_LENGTH as INVITE_CODE_LENGTH,
	normalizeInviteCode,
} from "./signup-invite-code";
export {
	challengeIsOver,
	safeNextPath,
	TWO_FACTOR_PAGE,
	TWO_FACTOR_SETUP_PAGE,
	totpSecretFromUri,
	twoFactorErrorMessage,
} from "./two-factor-page";
export {
	needsTwoFactorSetup,
	TWO_FACTOR_REQUIRED_MESSAGE,
	twoFactorIsOn,
} from "./two-factor-policy";

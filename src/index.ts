/**
 * `@kornorg/auth`: the org template's sign-in and permissions as one versioned package
 * (typescript-template#167). Server side: `createAuth()`, the hardening it is built from,
 * ownership and role helpers, invitations, account deletion. The browser-safe rules are
 * re-exported from `./client`.
 */

export {
	ACCOUNT_DELETION_ERROR,
	AccountDeletionBlockedError,
	type AccountDeletionOptions,
	accountDeletion,
	type DeletedAccount,
	hashedAccountId,
	totpKey,
	verifyTotp,
} from "./account-deletion";
export {
	AUTH_EXPLICITLY_PURGED,
	AUTH_NOT_USER_DATA,
	allTables,
	cascadesFromUser,
	directUserColumn,
	type PurgeTables,
	purgeAuthRows,
	tableName,
} from "./account-purge";
export * from "./client";
export {
	type Auth,
	type AuthEmail,
	type AuthPolicy,
	type AuthSchema,
	authPolicyOf,
	type CreateAuthOptions,
	createAuth,
	durationLabel,
	passwordPolicyRefusal,
} from "./create-auth";
export type { AuthDatabase, DatabaseSource } from "./database";
export {
	hardenedAuthOptions,
	PASSWORD_RESET_POLICY,
	type SocialCredentials,
	socialProvidersFrom,
} from "./hardening";
export { expoOriginPlugin, type MobileOptions, mobileAuth } from "./mobile";
export {
	assertOwnedRefs,
	NotOwnedError,
	type OwnedRef,
	type OwnedTable,
	ownedBy,
} from "./ownership";
export { AUTH_RATE_RULES } from "./rate-rules";
export { publicSignupOpen } from "./signup";
export {
	admitSignup,
	CONSENT_MESSAGE,
	closedSignupMessage,
	emailSignUpGate,
	generateInviteCode,
	hashInviteCode,
	INVITE_DEFAULT_DAYS,
	INVITE_MAX_DAYS,
	INVITE_REFUSED_MESSAGE,
	INVITE_REQUIRED_MESSAGE,
	type InviteStore,
	inviteHashFromCreation,
	inviteHashOf,
	newInvite,
	redeemInviteOnCreate,
} from "./signup-invite";
export {
	createDatabaseInviteStore,
	createInvite,
	listInvites,
	revokeInvite,
} from "./signup-invite-store";
export {
	socialSignUpConsent,
	socialSignUpGate,
	stampSocialSignUpConsent,
} from "./social-sign-up-gate";
export {
	authenticatorLabel,
	FRESH_SIGN_IN_SECONDS,
	isSocialCallbackPath,
	isSocialSignInPath,
	socialSecondFactor,
	staleSignInRefusal,
	TWO_FACTOR_CHALLENGE_SECONDS,
	TWO_FACTOR_COOKIE_NAME,
	twoFactorGuard,
	twoFactorPlugins,
	twoFactorRedirectFor,
	twoFactorRequestRefusal,
} from "./two-factor";
export { hasPasswordLogin } from "./two-factor-account";
export { USER_ADDITIONAL_FIELDS } from "./user-fields";

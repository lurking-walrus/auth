/**
 * `@kornorg/auth`: the org template's sign-in and permissions as one versioned package
 * (typescript-template#167). What an app calls: `createAuth()` and its types, invitations,
 * ownership and roles, account deletion. The browser-safe rules are re-exported from
 * `./client`. The pieces `createAuth()` wires up itself are not public (README, "What is
 * public"; `public-api.test.ts` pins the list).
 */

export {
	ACCOUNT_DELETION_ERROR,
	AccountDeletionBlockedError,
	type DeletedAccount,
} from "./account-deletion";
export { allTables, type PurgeTables, purgeAuthRows, tableName } from "./account-purge";
export * from "./client";
export {
	type Auth,
	type AuthEmail,
	type AuthPolicy,
	type AuthSchema,
	authPolicyOf,
	type CreateAuthOptions,
	createAuth,
} from "./create-auth";
export type { AuthDatabase, DatabaseSource } from "./database";
export type { GoogleRelay } from "./google-relay";
export type { SocialCredentials } from "./hardening";
export type { MobileOptions } from "./mobile";
export {
	assertOwnedRefs,
	NotOwnedError,
	type OwnedRef,
	type OwnedTable,
	ownedBy,
} from "./ownership";
export {
	INVITE_DEFAULT_DAYS,
	INVITE_MAX_DAYS,
	INVITE_REFUSED_MESSAGE,
	INVITE_REQUIRED_MESSAGE,
	type InviteStore,
	inviteHashOf,
	newInvite,
} from "./signup-invite";
export {
	createDatabaseInviteStore,
	createInvite,
	listInvites,
	revokeInvite,
} from "./signup-invite-store";
export { hasPasswordLogin } from "./two-factor-account";

/**
 * `@kornorg/auth/testing`: the test kit an app runs in its own Vitest suite, so a new version
 * of this package proves, in that app, that sign-in still holds and that one account still
 * can't reach another's data. `formPostProblems` checks the app's own auth forms.
 *
 * Needs `vitest` and `@electric-sql/pglite` (plus `drizzle-kit` when tables come from the
 * schema rather than migrations) in the app's devDependencies. Never import it from app code.
 */
export type { AuthPolicy } from "./policy";
export {
	type AccountPurgeDeletion,
	type AccountPurgeLists,
	accountPurgeCoverage,
	defineAccountPurgeSuite,
} from "./testing/account-purge";
export {
	type AuthFlowOverrides,
	type AuthFlowSuiteOptions,
	defineAuthFlowSuite,
} from "./testing/auth-flows";
export {
	type CliAuthHarness,
	type CliAuthSuiteOptions,
	defineCliAuthSuite,
} from "./testing/cli-auth";
export { createTestDb, insertUser, type TestDb } from "./testing/db";
export { formPostProblems } from "./testing/form-post";
export {
	type AuthHandler,
	authPost,
	CookieJar,
	nextClientAddress,
	secretOfTotpUri,
	totp,
} from "./testing/http";
export {
	type CallInit,
	callAction,
	callRoute,
	defineTenantIsolationSuite,
	discoverActions,
	discoverRoutes,
	HTTP_METHODS,
	type IsolationAccount,
	type IsolationHarness,
	type IsolationSpec,
	leaks,
	rowsNaming,
	type TenantIsolationSuiteOptions,
} from "./testing/tenant-isolation";

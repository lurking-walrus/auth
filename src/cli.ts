/**
 * `@kornorg/auth/cli`: the server half of command-line sign-in, for an app whose CLI is
 * built on cli-kit. `createCliAuth()` and `@kornorg/auth/cli/schema` are all an app needs;
 * `defineCliAuthSuite` in `@kornorg/auth/testing` proves the wiring.
 */
export { cliClientId, OOB_REDIRECT_URI } from "./cli/protocol";
export {
	type CliApprover,
	type CliAuth,
	type CliAuthOptions,
	type CliDecision,
	type CliDevice,
	CliTwoFactorRequiredError,
	type CliUser,
	createCliAuth,
} from "./cli/server";

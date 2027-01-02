/**
 * Every name an entry point exports is covered by semver, so adding or removing one is a
 * decision: change the list here, the README's "What is public" and the CHANGELOG together.
 * Read from the source files, so types are listed too.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = import.meta.dirname;

/** The names a module exports. Refuses a form it can't read, rather than miss a name. */
function exportedNames(file: string): string[] {
	const code = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\/|(?<![:\\])\/\/.*$/gm, "");
	const names: string[] = [];
	for (const [statement] of code.matchAll(/^export\b[^;{=(]*(\{[^}]*\})?[^;\n{(=]*/gm)) {
		const list = /^export\s+(?:type\s+)?\{([^}]*)\}/.exec(statement);
		const star = /^export \* from "(\.[^"]+)"/.exec(statement);
		const declared = /^export (?:async )?(?:const|function|class|type|interface) (\w+)/.exec(
			statement,
		);
		if (list) {
			for (const item of list[1]!.split(",").map((part) => part.trim())) {
				if (item)
					names.push(
						item
							.replace(/^type\s+/, "")
							.split(/\s+as\s+/)
							.at(-1)!,
					);
			}
		} else if (star) {
			const target = resolve(dirname(file), star[1]!);
			names.push(...exportedNames(existsSync(`${target}.ts`) ? `${target}.ts` : target));
		} else if (declared) names.push(declared[1]!);
		else throw new Error(`Unreadable export in ${file}: ${statement}`);
	}
	return names.sort();
}

const CLIENT = `
	ACCOUNT_DELETION_PATH AccountDeletionFacts AccountDeletionRequest DELETE_CONFIRMATION_WORD
	DeletionRefusal INVITE_CODE_ALPHABET INVITE_CODE_LENGTH MAX_PASSWORD_LENGTH MIN_PASSWORD_LENGTH
	REAUTH_FRESH_SECONDS REQUIRE_COMPOSITION ROLES ROLE_REQUIRED_MESSAGE Role STRENGTH_LABELS
	SignUpInput googleSignUpBody socialErrorMessage TWO_FACTOR_PAGE TWO_FACTOR_REQUIRED_ERROR TWO_FACTOR_REQUIRED_MESSAGE
	TWO_FACTOR_SETUP_PAGE TWO_FACTOR_SETUP_PATH challengeIsOver deletionRequestRefusal hasRole
	isRole needsTwoFactorSetup normalizeInviteCode passwordError passwordSchema passwordScore
	roleOf safeNextPath sessionIsFresh signUpSchema totpSecretFromUri twoFactorErrorMessage
	twoFactorIsOn PendingSignInMethod SIGN_IN_METHODS_PATH SIGN_IN_METHOD_ERROR
	SIGN_IN_METHOD_MESSAGE SignInMethodResult SignInMethods SignInMethodsClientOptions
	signInMethodsClient
`;

const PUBLIC: Record<string, string> = {
	".": `${CLIENT}
		ACCOUNT_DELETION_ERROR AccountDeletionBlockedError Auth AuthDatabase AuthEmail AuthPolicy
		AuthSchema CreateAuthOptions DatabaseSource DeletedAccount GoogleRelay INVITE_DEFAULT_DAYS
		INVITE_MAX_DAYS INVITE_REFUSED_MESSAGE INVITE_REQUIRED_MESSAGE InviteStore MobileOptions
		NotOwnedError OwnedRef OwnedTable PurgeTables SocialCredentials allTables assertOwnedRefs authPolicyOf
		createAuth createDatabaseInviteStore createInvite hasPasswordLogin inviteHashOf listInvites
		newInvite ownedBy purgeAuthRows revokeInvite tableName
	`,
	"./client": CLIENT,
	"./schema": "account authTables rateLimit session signupInvite twoFactor user verification",
	"./cli": `
		CliApprover CliAuth CliAuthOptions CliDecision CliDevice CliTwoFactorRequiredError CliUser
		OOB_REDIRECT_URI cliClientId createCliAuth
	`,
	"./cli/schema": "cliAuthCode cliSession",
	"./next": `
		AuthHelpers AuthHelpersOptions AuthLike SIGNED_OUT_MESSAGE SessionOf createActionClients
		createAuthHelpers toNextJsHandler
	`,
	"./testing": `
		AccountPurgeDeletion AccountPurgeLists AuthFlowOverrides AuthFlowSuiteOptions AuthHandler
		AuthPolicy CallInit CliAuthHarness CliAuthSuiteOptions CookieJar HTTP_METHODS IsolationAccount IsolationHarness IsolationSpec
		TenantIsolationSuiteOptions TestDb accountPurgeCoverage authPost callAction callRoute
		createTestDb defineAccountPurgeSuite defineAuthFlowSuite defineCliAuthSuite defineTenantIsolationSuite
		discoverActions discoverRoutes formPostProblems insertUser leaks nextClientAddress rowsNaming secretOfTotpUri
		totp
	`,
	"./google":
		"GoogleRelay GoogleSignInOptions SignInMethodsOptions googleSignIn signInMethodsWiringProblems",
	"./google-button": "GoogleButton GoogleButtonProps",
	"./sign-in-methods": `
		ConnectPrompt ConnectPromptProps SignInMethods SignInMethodsClassNames SignInMethodsProps
		connectPromptMessage usePendingSignInMethod
	`,
	"./client-ip": "ClientIp ClientIpOptions createClientIp",
	"./origin-verify": "originVerifyValue",
};

const file = (entry: string) =>
	join(SRC, entry === "." ? "index.ts" : `${entry.slice(2).replace("/", "-")}.ts`);

describe("the public names", () => {
	it("has the entry points package.json lists", () => {
		const { exports } = JSON.parse(readFileSync(join(SRC, "..", "package.json"), "utf8"));
		expect(Object.keys(exports).filter((key) => key !== "./package.json")).toEqual(
			Object.keys(PUBLIC),
		);
	});

	it.each(Object.entries(PUBLIC))("%s exports exactly these", async (entry, names) => {
		const listed = names.trim().split(/\s+/).sort();
		expect(exportedNames(file(entry))).toEqual(listed);
		// What exists at run time is among them: nothing slips past the reading above.
		const loaded = Object.keys(await import(file(entry)));
		expect(loaded.filter((name) => !listed.includes(name))).toEqual([]);
	});
});

/** Apps whose sign-in is wired wrongly. Each `describe` is one such app. */
import { type BetterAuthOptions, betterAuth } from "better-auth";
import { describe } from "vitest";
import { createAuth } from "../../create-auth";
import { type AuthFlowOverrides, defineAuthFlowSuite } from "../../testing/auth-flows";
import { createTestDb } from "../db";

const BASE = "http://localhost:3000";
const LEGAL = "2026-01-01";

const options = (overrides: AuthFlowOverrides) => ({
	secret: "test-secret-test-secret-test-secret-1234",
	baseURL: BASE,
	legalVersion: LEGAL,
	nextCookies: false,
	...overrides,
});

/** An app that calls better-auth itself, so `createAuth()` can't refuse what it loosens. */
const ownBetterAuth =
	(loosened: BetterAuthOptions) =>
	(overrides: AuthFlowOverrides): ReturnType<typeof createAuth> =>
		betterAuth({
			...createAuth(options(overrides)).options,
			...loosened,
		}) as unknown as ReturnType<typeof createAuth>;

const suite = { createDb: createTestDb, legalVersion: LEGAL, baseURL: BASE };

for (const [name, loosened] of Object.entries<BetterAuthOptions>({
	"csrf-check-off": { advanced: { disableCSRFCheck: true } },
	"origin-check-off": { advanced: { disableOriginCheck: true } },
	"every-origin-trusted": { trustedOrigins: ["https://*", "http://*"] },
})) {
	describe(name, () => defineAuthFlowSuite({ ...suite, build: ownBetterAuth(loosened) }));
}

/** The app as it really runs: sign-up open and two-factor off. */
const looseApp = createAuth({
	...options({
		db: () => {
			throw new Error("the policy check reads no database");
		},
		signupEnabled: true,
		requireTwoFactor: false,
		requireEmailVerification: false,
		sendEmail: async () => {},
	}),
});

describe("loose-app-options", () =>
	defineAuthFlowSuite({
		...suite,
		build: (overrides) => createAuth(options(overrides)),
		app: { auth: looseApp, policy: { signupEnabled: false, requireTwoFactor: true } },
	}));

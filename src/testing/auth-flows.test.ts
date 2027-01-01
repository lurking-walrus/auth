import { createAuth } from "../create-auth";
import { createTestDb } from "../test-fixtures/db";
import { defineAuthFlowSuite } from "./auth-flows";

/**
 * The test kit run against `createAuth()` itself, the way an app runs it against its own
 * options: if a change here weakens a flow, this fails before any app sees it.
 */
const options = {
	secret: "test-secret-test-secret-test-secret-1234",
	baseURL: "http://localhost:3000",
	legalVersion: "2026-01-01",
	nextCookies: false,
};

defineAuthFlowSuite({
	createDb: createTestDb,
	build: (overrides) => createAuth({ ...options, ...overrides }),
	app: {
		// The defaults: sign-up closed, two-factor required.
		auth: createAuth({
			...options,
			db: () => {
				throw new Error("the policy check reads no database");
			},
			sendEmail: async () => {},
		}),
		policy: { signupEnabled: false, requireTwoFactor: true },
	},
	legalVersion: "2026-01-01",
	baseURL: "http://localhost:3000",
});

/** And with the parts an app may leave out. */
defineAuthFlowSuite({
	createDb: createTestDb,
	build: (overrides) =>
		createAuth({
			...options,
			twoFactor: false,
			accountDeletion: false,
			...overrides,
		}),
	twoFactor: false,
	accountDeletion: false,
	legalVersion: "2026-01-01",
	baseURL: "http://localhost:3000",
});

/** Two-factor off but deletion kept: deleting asks for the password alone. */
defineAuthFlowSuite({
	createDb: createTestDb,
	build: (overrides) => createAuth({ ...options, twoFactor: false, ...overrides }),
	twoFactor: false,
	legalVersion: "2026-01-01",
	baseURL: "http://localhost:3000",
});

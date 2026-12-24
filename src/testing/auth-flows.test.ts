import { createAuth } from "../create-auth";
import { createTestDb } from "../test-fixtures/db";
import { defineAuthFlowSuite } from "./auth-flows";

/**
 * The test kit run against `createAuth()` itself, the way an app runs it against its own
 * options: if a change here weakens a flow, this fails before any app sees it.
 */
defineAuthFlowSuite({
	createDb: createTestDb,
	build: (overrides) =>
		createAuth({
			secret: "test-secret-test-secret-test-secret-1234",
			baseURL: "http://localhost:3000",
			legalVersion: "2026-01-01",
			nextCookies: false,
			...overrides,
		}),
	legalVersion: "2026-01-01",
	baseURL: "http://localhost:3000",
});

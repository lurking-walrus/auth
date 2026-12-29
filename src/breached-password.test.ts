import { haveIBeenPwned } from "better-auth/plugins";
import { afterEach, expect, it, vi } from "vitest";
import { createAuth } from "./create-auth";
import { createTestDb } from "./test-fixtures/db";
import { authPost } from "./testing/http";

afterEach(() => {
	vi.unstubAllGlobals();
});

it("takes better-auth's breached-password plugin, the README's route to that check", async () => {
	const password = "a long breached passphrase";
	// The service's answer: the rest of this passphrase's SHA-1, and how often it was seen.
	const listed = "481DDE9143A8716E46427A1F82C42B7DBBA";
	vi.stubGlobal("fetch", async () => new Response(`${listed}:12`));
	const auth = createAuth({
		db: await createTestDb(),
		secret: "test-secret-test-secret-test-secret-1234",
		baseURL: "http://localhost:3000",
		legalVersion: "2026-01-01",
		signupEnabled: true,
		sendEmail: async () => {},
		plugins: [haveIBeenPwned()],
	});
	const response = await authPost(
		auth,
		"/sign-up/email",
		{ email: "a@example.com", password, name: "A", legalAcceptedVersion: "2026-01-01" },
		{ baseURL: "http://localhost:3000" },
	);
	expect(response.status).toBe(400);
	expect(await response.text()).toContain("compromised");
});

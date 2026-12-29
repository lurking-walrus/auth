import { createHash } from "node:crypto";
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
	const hash = createHash("sha1").update(password).digest("hex").toUpperCase();
	vi.stubGlobal("fetch", async () => new Response(`${hash.slice(5)}:12`));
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

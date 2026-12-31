import { describe, expect, expectTypeOf, it } from "vitest";
import {
	type AuthEmail,
	authPolicyOf,
	createAuth,
	durationLabel,
	passwordPolicyRefusal,
} from "./create-auth";
import { socialProvidersFrom } from "./hardening";
import * as schema from "./test-fixtures/app-schema";
import { createTestDb, type TestDb } from "./test-fixtures/db";
import { authPost, CookieJar } from "./testing/http";

const BASE = "http://localhost:3000";
const LEGAL = "2026-01-01";
const base = {
	secret: "test-secret-test-secret-test-secret-1234",
	baseURL: BASE,
	legalVersion: LEGAL,
	sendEmail: async () => {},
};

describe("createAuth", () => {
	it("refuses to build without a secret, a base URL or a legal version", () => {
		const db = {} as TestDb;
		expect(() => createAuth({ ...base, db, secret: "" })).toThrow("secret");
		expect(() => createAuth({ ...base, db, baseURL: "" })).toThrow("baseURL");
		expect(() => createAuth({ ...base, db, legalVersion: "" })).toThrow("legalVersion");
	});

	it("defaults to closed sign-up, required two-factor and required email verification", async () => {
		const db = await createTestDb();
		const auth = createAuth({ ...base, db });
		expect(authPolicyOf(auth)).toEqual({ requireTwoFactor: true, signupEnabled: false });
		expect(authPolicyOf({})).toBeNull();
		const ctx = await auth.$context;
		expect(ctx.options.emailAndPassword?.requireEmailVerification).toBe(true);
		expect(ctx.options.emailAndPassword?.revokeSessionsOnPasswordReset).toBe(true);
		expect(ctx.options.account?.accountLinking?.trustedProviders).toEqual([]);
		expect(ctx.options.rateLimit?.storage).toBe("database");
		// better-auth's own /delete-user stays off (ADR-0031).
		expect(
			(ctx.options.user as { deleteUser?: { enabled?: boolean } } | undefined)?.deleteUser?.enabled,
		).not.toBe(true);
	});

	it("keeps nextCookies() last, after the app's own plugins", async () => {
		const db = await createTestDb();
		const auth = createAuth({ ...base, db, plugins: [{ id: "app-plugin" }] });
		const ids = ((await auth.$context).options.plugins ?? []).map((p) => p.id);
		expect(ids.at(-1)).toBe("next-cookies");
		expect(ids.at(-2)).toBe("app-plugin");
		expect(ids).toEqual(
			expect.arrayContaining([
				"email-sign-up-gate",
				"social-sign-up-gate",
				"two-factor",
				"two-factor-guard",
				"social-second-factor",
				"account-deletion",
			]),
		);
	});

	it("trusts the mobile app's scheme and the app's own origins", async () => {
		const db = await createTestDb();
		const auth = createAuth({
			...base,
			db,
			mobile: { appScheme: "my-app" },
			trustedOrigins: ["https://admin.example.com"],
		});
		const ctx = await auth.$context;
		expect(ctx.isTrustedOrigin("my-app://home")).toBe(true);
		expect(ctx.isTrustedOrigin("https://admin.example.com")).toBe(true);
		expect(ctx.isTrustedOrigin("exp://192.168.1.10:8081")).toBe(false);
		expect(ctx.options.plugins?.some((p) => p.id === "expo-origin")).toBe(true);
	});

	it("works with a database getter, and sends the reset email with its link", async () => {
		const db = await createTestDb();
		const emails: AuthEmail[] = [];
		const auth = createAuth({
			...base,
			db: () => db,
			signupEnabled: true,
			requireEmailVerification: false,
			nextCookies: false,
			sendEmail: async (email) => {
				emails.push(email);
			},
		});
		const jar = new CookieJar();
		const signedUp = await authPost(
			auth,
			"/sign-up/email",
			{
				email: "a@example.com",
				password: "correct horse battery staple 9",
				name: "A",
				legalAcceptedVersion: LEGAL,
			},
			{ baseURL: BASE, jar },
		);
		expect(signedUp.status).toBe(200);
		expect((await db.select().from(schema.user)).map((u) => u.email)).toEqual(["a@example.com"]);
		await authPost(
			auth,
			"/request-password-reset",
			{ email: "a@example.com", redirectTo: "/reset-password" },
			{ baseURL: BASE },
		);
		const reset = emails.find((e) => e.kind === "reset-password");
		expect(reset?.to).toBe("a@example.com");
		expect(reset?.text).toContain(reset?.url);
		expect(reset?.text).toContain("1 hour");
		// Strengthened from the template: the full policy also holds on a reset and a change.
		const token = new URL(reset?.url ?? "http://x/").pathname.split("/").pop();
		const weak = await authPost(
			auth,
			"/reset-password",
			{ token, newPassword: "iloveyou1234" },
			{ baseURL: BASE },
		);
		expect(weak.status).toBe(400);
		expect(await weak.text()).toContain("too common");
		const change = await authPost(
			auth,
			"/change-password",
			{ currentPassword: "correct horse battery staple 9", newPassword: "iloveyou1234" },
			{ baseURL: BASE, jar },
		);
		expect(change.status).toBe(400);
		expect(await change.text()).toContain("too common");
	});

	it("infers the user fields on the session type", () => {
		type Session = ReturnType<typeof createAuth>["$Infer"]["Session"];
		expectTypeOf<Session["user"]>().toHaveProperty("role");
		expectTypeOf<Session["user"]>().toHaveProperty("legalAcceptedVersion");
	});
});

describe("passwordPolicyRefusal", () => {
	it("checks the field each route carries the password in", () => {
		expect(passwordPolicyRefusal("/sign-up/email", { password: "iloveyou1234" })).toMatch(
			/too common/,
		);
		expect(passwordPolicyRefusal("/reset-password", { newPassword: "short" })).toMatch(/at least/);
		expect(passwordPolicyRefusal("/change-password", { newPassword: "aaaaaaaaaaaa" })).toMatch(
			/repeating/,
		);
		expect(
			passwordPolicyRefusal("/reset-password", { newPassword: "correct horse battery staple" }),
		).toBeNull();
		expect(passwordPolicyRefusal("/sign-in/email", { password: "short" })).toBeNull();
		expect(passwordPolicyRefusal(undefined, {})).toBeNull();
	});
});

describe("durationLabel", () => {
	it("reads like the template's email copy", () => {
		expect(durationLabel(3600)).toBe("1 hour");
		expect(durationLabel(7200)).toBe("2 hours");
		expect(durationLabel(1800)).toBe("30 minutes");
		expect(durationLabel(60)).toBe("1 minute");
	});
});

describe("socialProvidersFrom", () => {
	it("registers a provider only with both its id and secret, never signing up by itself", () => {
		expect(socialProvidersFrom({ google: { clientId: "id" } }, true)).toEqual({});
		const providers = socialProvidersFrom(
			{
				google: { clientId: "g", clientSecret: "gs" },
				apple: { clientId: "a", clientSecret: "as" },
				microsoft: { clientId: "m", clientSecret: "ms", tenantId: "contoso" },
			},
			true,
		);
		expect(providers.google?.disableImplicitSignUp).toBe(true);
		expect(providers.apple?.disableImplicitSignUp).toBe(true);
		expect(providers.microsoft).toMatchObject({ disableImplicitSignUp: true, tenantId: "contoso" });
		expect(
			socialProvidersFrom({ microsoft: { clientId: "m", clientSecret: "ms" } }, true).microsoft,
		).not.toHaveProperty("tenantId");
	});
});

/** The options that leave parts out or change the limits: `twoFactor`, `rateLimit`, `accountDeletion`. */

import type { BetterAuthPlugin } from "better-auth";
import { twoFactor } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { DeletedAccount } from "./account-deletion";
import { type CreateAuthOptions, createAuth } from "./create-auth";
import { socialErrorMessage } from "./google-client";
import { authPolicyOf } from "./policy";
import { AUTH_RATE_RULES, mergeRateRules } from "./rate-rules";
import * as schema from "./test-fixtures/app-schema";
import { createTestDb, type TestDb } from "./test-fixtures/db";
import {
	BASE,
	Browser,
	EMAIL,
	LEGAL,
	PASSWORD,
	sessions,
	stubGoogle,
} from "./test-fixtures/google-apps";
import { secretOfTotpUri, totp } from "./testing/http";

const REFUSED = "TWO_FACTOR_UNAVAILABLE";

const base = {
	secret: "test-secret-test-secret-test-secret-1234",
	baseURL: BASE,
	legalVersion: LEGAL,
	sendEmail: async () => {},
};

type Extra = Partial<CreateAuthOptions<BetterAuthPlugin[]>>;

function build(db: TestDb, extra: Extra = {}) {
	return createAuth({
		...base,
		db,
		signupEnabled: true,
		requireEmailVerification: false,
		nextCookies: false,
		social: { google: { clientId: "id", clientSecret: "client-secret" } },
		...extra,
	});
}
/** Two-factor on but optional, as the app ran before it turned two-factor off. */
const before = (db: TestDb) => build(db, { requireTwoFactor: false });
const off = (db: TestDb, extra: Extra = {}) => build(db, { twoFactor: false, ...extra });

/** A person who set up an authenticator while the app offered it, still signed in. */
async function enrolled(db: TestDb) {
	const browser = new Browser(before(db));
	expect((await browser.signUp()).status).toBe(200);
	const enable = await browser.json<{ totpURI: string }>("/two-factor/enable", {
		password: PASSWORD,
	});
	const secret = secretOfTotpUri(enable.body.totpURI);
	expect((await browser.send("/two-factor/verify-totp", { code: totp(secret) })).status).toBe(200);
	return { browser, secret };
}

const enrol = (db: TestDb) => db.update(schema.user).set({ twoFactorEnabled: true });

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("the defaults", () => {
	it("mount two-factor and account deletion, and limit with the package's rules", async () => {
		const auth = build(await createTestDb());
		const ids = (auth.options.plugins ?? []).map((p) => p.id);
		expect(ids).toEqual(expect.arrayContaining(["two-factor", "account-deletion"]));
		expect(auth.options.rateLimit).toMatchObject({ enabled: true, storage: "database" });
		expect(auth.options.rateLimit?.customRules).toBe(AUTH_RATE_RULES);
		expect(auth.options.databaseHooks).not.toHaveProperty("session");
		expect(authPolicyOf(auth)?.requireTwoFactor).toBe(true);
	});
});

describe("twoFactor: false", () => {
	it("mounts no two-factor route, and doesn't require it", async () => {
		const db = await createTestDb();
		const auth = off(db);
		const routes = Object.values(twoFactor().endpoints)
			.map((endpoint) => (endpoint as { path?: string }).path)
			.filter((path): path is string => Boolean(path));
		expect(routes).toContain("/two-factor/enable");
		const browser = new Browser(auth);
		expect((await browser.signUp()).status).toBe(200);
		for (const path of routes) {
			expect((await browser.send(path, {})).status, path).toBe(404);
		}
		expect(authPolicyOf(auth)?.requireTwoFactor).toBe(false);
		expect((await browser.json("/get-session")).body).toMatchObject({
			user: { twoFactorEnabled: false },
		});
	});

	it("refuses contradictions", async () => {
		const db = await createTestDb();
		expect(() => off(db, { requireTwoFactor: true })).toThrow("requireTwoFactor");
		expect(() => off(db, { plugins: [twoFactor()] })).toThrow("two-factor plugin");
		expect(() => off(db, { requireTwoFactor: false })).not.toThrow();
	});

	it("refuses an enrolled account's password sign-in, and says why only to its owner", async () => {
		const db = await createTestDb();
		await enrolled(db);
		await db.delete(schema.session);
		const browser = new Browser(off(db));
		const wrong = await browser.signIn(EMAIL, "not the password 123");
		expect(await wrong.json()).toMatchObject({ code: "INVALID_EMAIL_OR_PASSWORD" });
		const right = await browser.signIn();
		expect(right.status).toBe(403);
		expect(await right.json()).toMatchObject({ code: REFUSED });
		expect(browser.jar.has("session_token")).toBe(false);
		expect(await sessions(db)).toEqual([]);
	});

	it("refuses an enrolled account's Google sign-in", async () => {
		const db = await createTestDb();
		stubGoogle();
		const browser = new Browser(off(db));
		await browser.signUpWithGoogle();
		expect(await sessions(db)).toHaveLength(1);
		await db.delete(schema.session);
		await enrol(db);
		const returning = new Browser(off(db));
		const landed = await returning.signInWithGoogle();
		expect(landed.pathname).toBe("/sign-in");
		expect(landed.searchParams.get("error")).toBe(REFUSED);
		expect(socialErrorMessage(REFUSED)).toContain("two-factor");
		expect(returning.jar.has("session_token")).toBe(false);
		expect(await sessions(db)).toEqual([]);
	});

	it("refuses an enrolled account's Google ID-token sign-in", async () => {
		const db = await createTestDb();
		const auth = off(db);
		for (const provider of (await auth.$context).socialProviders) {
			Object.assign(provider.options ?? {}, { verifyIdToken: async () => true });
		}
		stubGoogle();
		await new Browser(auth).signUpWithGoogle();
		await db.delete(schema.session);
		const claims = { sub: "google-1", email: EMAIL, email_verified: true, name: "Person" };
		const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
		const body = {
			provider: "google",
			idToken: { token: `${part({ alg: "none" })}.${part(claims)}.x` },
		};
		// Not enrolled, it signs in: the refusal below is about the enrolment.
		expect((await new Browser(auth).send("/sign-in/social", body)).status).toBe(200);
		await db.delete(schema.session);
		await enrol(db);
		const refused = await new Browser(auth).send("/sign-in/social", body);
		expect(refused.status).toBe(403);
		expect(await refused.json()).toMatchObject({ code: REFUSED });
		expect(await sessions(db)).toEqual([]);
	});

	it("refuses the sign-in an email-verification link would give", async () => {
		const db = await createTestDb();
		const links: string[] = [];
		const browser = new Browser(
			off(db, {
				requireEmailVerification: true,
				sendEmail: async ({ url }) => {
					links.push(url);
				},
			}),
		);
		expect((await browser.signUp()).status).toBe(200);
		await enrol(db);
		const link = new URL(links[0] ?? "");
		const landed = await browser.send(`${link.pathname.replace("/api/auth", "")}${link.search}`);
		expect(landed.status).toBe(403);
		expect(await landed.json()).toMatchObject({ code: REFUSED });
		expect(browser.jar.has("session_token")).toBe(false);
		expect(await sessions(db)).toEqual([]);
	});

	it("keeps a session that already passed the code through a password change", async () => {
		const db = await createTestDb();
		const { browser } = await enrolled(db);
		const later = new Browser(off(db));
		later.jar = browser.jar;
		const changed = await later.send("/change-password", {
			currentPassword: PASSWORD,
			newPassword: "a brand new passphrase 42",
			revokeOtherSessions: true,
		});
		expect(changed.status).toBe(200);
		expect(await sessions(db)).toHaveLength(1);
	});

	it("still asks an enrolled account's code before deleting it", async () => {
		const db = await createTestDb();
		const { browser, secret } = await enrolled(db);
		const later = new Browser(off(db));
		later.jar = browser.jar;
		const body = { confirm: "DELETE", password: PASSWORD };
		expect((await later.send("/account/delete", body)).status).toBe(400);
		expect((await later.send("/account/delete", { ...body, code: "000000" })).status).toBe(403);
		expect(await db.select().from(schema.user)).toHaveLength(1);
		const done = await later.send("/account/delete", { ...body, code: totp(secret) });
		expect(done.status).toBe(200);
		expect(await db.select().from(schema.user)).toEqual([]);
		expect(await db.select().from(schema.twoFactor)).toEqual([]);
	});
});

describe("rateLimit", () => {
	async function attempts(extra: Extra, times: number, path = "/sign-in/email") {
		const browser = new Browser(build(await createTestDb(), extra), "192.0.2.50");
		const statuses: number[] = [];
		for (let i = 0; i < times; i++) {
			const body = { email: "a@example.com", password: "wrong password here 123" };
			statuses.push((await browser.send(path, body)).status);
		}
		return statuses.indexOf(429);
	}

	it("keeps the package's limits by default, and with an empty option", async () => {
		expect(await attempts({}, 6)).toBe(5);
		expect(await attempts({ rateLimit: {} }, 6)).toBe(5);
		expect(await attempts({ rateLimit: { rules: {} } }, 6)).toBe(5);
	});

	it("takes an app's rule for a path and keeps the others", async () => {
		const rules = { "/sign-in/email": { window: 60, max: 2 } };
		expect(await attempts({ rateLimit: { rules } }, 3)).toBe(2);
		const other = { "/sign-up/email": { window: 60, max: 2 } };
		expect(await attempts({ rateLimit: { rules: other } }, 6)).toBe(5);
	});

	it("turns one path's limit off with false, and all of them with enabled: false", async () => {
		expect(await attempts({ rateLimit: { rules: { "/sign-in/email": false } } }, 12)).toBe(-1);
		expect(await attempts({ rateLimit: { enabled: false } }, 12)).toBe(-1);
	});

	it("puts exact paths before wildcards, and the app's wildcard before the package's", () => {
		const keys = Object.keys(
			mergeRateRules({
				"/two-factor/verify-totp": { window: 60, max: 3 },
				"/sign-in/*": { window: 60, max: 3 },
			}),
		);
		expect(keys.indexOf("/two-factor/verify-totp")).toBeLessThan(keys.indexOf("/two-factor/*"));
		expect(keys.indexOf("/sign-in/email")).toBeLessThan(keys.indexOf("/sign-in/*"));
		expect(keys.indexOf("/sign-in/*")).toBeLessThan(keys.indexOf("/two-factor/*"));
		expect(keys).toEqual(expect.arrayContaining(Object.keys(AUTH_RATE_RULES)));
	});

	it.each([
		["a zero window", { rules: { "/x": { window: 0, max: 1 } } }],
		["a zero max", { rules: { "/x": { window: 1, max: 0 } } }],
		["a fraction", { rules: { "/x": { window: 1.5, max: 1 } } }],
		["a negative", { rules: { "/x": { window: 1, max: -1 } } }],
		["no max", { rules: { "/x": { window: 1 } } }],
		["true", { rules: { "/x": true } }],
		["a path without a slash", { rules: { x: { window: 1, max: 1 } } }],
		["a string for enabled", { enabled: "false" }],
	])("refuses %s", async (_name, rateLimit) => {
		const db = await createTestDb();
		expect(() => build(db, { rateLimit: rateLimit as never })).toThrow("rateLimit");
	});
});

describe("accountDeletion: false", () => {
	it("mounts no deletion route", async () => {
		const db = await createTestDb();
		const browser = new Browser(build(db, { accountDeletion: false, requireTwoFactor: false }));
		expect((await browser.signUp()).status).toBe(200);
		const body = { confirm: "DELETE", password: PASSWORD };
		expect((await browser.send("/account/delete", body)).status).toBe(404);
		expect((await browser.send("/delete-user", { password: PASSWORD })).status).toBe(404);
		expect(await db.select().from(schema.user)).toHaveLength(1);
	});

	it("refuses a deleteAccountData that would never run", async () => {
		const db = await createTestDb();
		const deleteAccountData = async () => {};
		expect(() => build(db, { accountDeletion: false, deleteAccountData })).toThrow("never runs");
		expect(() => build(db, { accountDeletion: true, deleteAccountData })).not.toThrow();
	});
});

describe("deleteAccountData", () => {
	it.each([true, false])("is told emailVerified: %s, as the database has it", async (verified) => {
		const db = await createTestDb();
		const told: DeletedAccount[] = [];
		const browser = new Browser(
			build(db, {
				requireTwoFactor: false,
				deleteAccountData: async (account) => {
					told.push(account);
				},
			}),
		);
		expect((await browser.signUp()).status).toBe(200);
		await db
			.update(schema.user)
			.set({ emailVerified: verified })
			.where(eq(schema.user.email, EMAIL));
		const body = { confirm: "DELETE", password: PASSWORD };
		expect((await browser.send("/account/delete", body)).status).toBe(200);
		expect(told).toEqual([{ id: expect.any(String), email: EMAIL, emailVerified: verified }]);
	});
});

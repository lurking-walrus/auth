import { describe, expect, it } from "vitest";
import { createAuth } from "./create-auth";
import * as schema from "./test-fixtures/app-schema";
import { createTestDb, type TestDb } from "./test-fixtures/db";
import { authPost, CookieJar } from "./testing/http";

const BASE = "http://localhost:3000";
const LEGAL = "2026-01-01";
const PASSWORD = "correct horse battery staple 9";
const SENT = "2000-01-01T00:00:00.000Z";

async function setup(mobile = false) {
	const db: TestDb = await createTestDb();
	const auth = createAuth({
		db,
		secret: "test-secret-test-secret-test-secret-1234",
		baseURL: BASE,
		legalVersion: LEGAL,
		signupEnabled: true,
		requireTwoFactor: false,
		requireEmailVerification: false,
		nextCookies: false,
		sendEmail: async () => {},
		...(mobile ? { mobile: { appScheme: "my-app" } } : {}),
	});
	const post = (path: string, body: object, jar?: CookieJar) =>
		authPost(auth, path, body, { baseURL: BASE, jar });
	const signUp = (extra: object = {}, jar = new CookieJar()) =>
		post(
			"/sign-up/email",
			{
				email: "a@example.com",
				password: PASSWORD,
				name: "A",
				legalAcceptedVersion: LEGAL,
				...extra,
			},
			jar,
		);
	const user = async () => (await db.select().from(schema.user))[0];
	return { db, auth, post, signUp, user };
}

describe("when the Terms were accepted", () => {
	it.each([
		["nothing", {}],
		["a date of its own", { legalAcceptedAt: SENT }],
		["null", { legalAcceptedAt: null }],
		["something that is no date", { legalAcceptedAt: { at: "soon" } }],
	])("is the server's time when the client sends %s", async (_what, extra) => {
		const { signUp, user } = await setup();
		const started = Date.now() - 1000;
		expect((await signUp(extra)).status).toBe(200);
		expect((await user())?.legalAcceptedAt?.getTime()).toBeGreaterThan(started);
	});

	it("is the server's time for a mobile app too, and for a call from server code", async () => {
		const { auth, user, db } = await setup(true);
		const started = Date.now() - 1000;
		await auth.api.signUpEmail({
			body: {
				email: "a@example.com",
				password: PASSWORD,
				name: "A",
				legalAcceptedVersion: LEGAL,
				legalAcceptedAt: new Date(SENT),
			},
		});
		expect((await user())?.legalAcceptedAt?.getTime()).toBeGreaterThan(started);
		// Code that writes the row itself keeps what it writes.
		await db.update(schema.user).set({ legalAcceptedVersion: "2027-01-01" });
		expect((await user())?.legalAcceptedVersion).toBe("2027-01-01");
	});
});

describe("/update-user", () => {
	it.each([
		[{ legalAcceptedVersion: "9999" }],
		[{ legalAcceptedVersion: null }],
		[{ legalAcceptedVersion: "" }],
		[{ legalAcceptedAt: SENT }],
		[{ legalAcceptedAt: null }],
		[{ name: "B", legalAcceptedAt: SENT }],
	])("refuses %j and changes nothing", async (change) => {
		const { post, signUp, user } = await setup();
		const jar = new CookieJar();
		await signUp({}, jar);
		const before = await user();
		const response = await post("/update-user", change, jar);
		expect(response.status).toBe(400);
		expect(await response.text()).toContain("Terms acceptance");
		expect(await user()).toEqual(before);
	});

	it("refuses the same from auth.api, and still changes a name", async () => {
		const { auth, post, signUp, user } = await setup();
		const jar = new CookieJar();
		const signedUp = await signUp({}, jar);
		const headers = new Headers({
			cookie: signedUp.headers
				.getSetCookie()
				.map((cookie) => cookie.split(";")[0])
				.join("; "),
		});
		await expect(
			auth.api.updateUser({ body: { legalAcceptedVersion: "9999" }, headers }),
		).rejects.toThrow("Terms acceptance");
		expect((await post("/update-user", { name: "B" }, jar)).status).toBe(200);
		expect((await user())?.name).toBe("B");
	});
});

describe("/change-password", () => {
	it("answers with the replacement session when the request didn't ask to revoke", async () => {
		const { db, post, signUp } = await setup();
		const jar = new CookieJar();
		await signUp({}, jar);
		const [before] = await db.select().from(schema.session);
		const response = await post(
			"/change-password",
			{ currentPassword: PASSWORD, newPassword: "a brand new passphrase 42" },
			jar,
		);
		expect(response.status).toBe(200);
		const { token } = (await response.json()) as { token: string };
		const after = await db.select().from(schema.session);
		expect(after.map((s) => s.token)).toEqual([token]);
		expect(token).not.toBe(before?.token);
	});

	it("leaves every session when the current password is wrong", async () => {
		const { db, post, signUp } = await setup();
		const jar = new CookieJar();
		await signUp({}, jar);
		await post("/sign-in/email", { email: "a@example.com", password: PASSWORD });
		const response = await post(
			"/change-password",
			{ currentPassword: "not the password 1", newPassword: "a brand new passphrase 42" },
			jar,
		);
		expect(response.status).toBe(400);
		expect(await db.select().from(schema.session)).toHaveLength(2);
	});
});

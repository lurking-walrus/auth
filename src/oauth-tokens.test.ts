import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAuth } from "./create-auth";
import * as schema from "./test-fixtures/app-schema";
import { createTestDb, type TestDb } from "./test-fixtures/db";
import { CookieJar, nextClientAddress } from "./testing/http";

const BASE = "http://localhost:3000";
const EMAIL = "person@example.com";

afterEach(() => {
	vi.unstubAllGlobals();
});

/** Google's token endpoint. The callback flow decodes the id token without verifying it. */
function stubGoogle(tokens: { access_token: string; refresh_token?: string }) {
	const claims = { sub: "google-1", email: EMAIL, email_verified: true, name: "Person" };
	const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
	vi.stubGlobal("fetch", async () =>
		Response.json({
			...tokens,
			id_token: `${part({ alg: "none" })}.${part(claims)}.x`,
			expires_in: 3600,
			token_type: "Bearer",
		}),
	);
}

/** A whole Google sign-in: the redirect out, then the provider's callback. */
async function googleSignIn(auth: ReturnType<typeof createAuth>, jar: CookieJar) {
	const send = async (path: string, init: RequestInit = {}) => {
		const response = await auth.handler(
			new Request(`${BASE}/api/auth${path}`, {
				...init,
				headers: {
					"content-type": "application/json",
					origin: BASE,
					cookie: jar.header(),
					"x-forwarded-for": nextClientAddress(),
				},
			}),
		);
		jar.take(response);
		return response;
	};
	const start = await send("/sign-in/social", {
		method: "POST",
		body: JSON.stringify({ provider: "google", callbackURL: "/dashboard" }),
	});
	const { url } = (await start.json()) as { url: string };
	const state = new URL(url).searchParams.get("state");
	return send(`/callback/google?code=abc&state=${state}`);
}

async function setUp() {
	const db = await createTestDb();
	await db
		.insert(schema.user)
		.values({ id: "u1", name: "Person", email: EMAIL, emailVerified: true });
	const auth = createAuth({
		db,
		secret: "test-secret-test-secret-test-secret-1234",
		baseURL: BASE,
		legalVersion: "2026-01-01",
		sendEmail: async () => {},
		nextCookies: false,
		social: { google: { clientId: "id", clientSecret: "client-secret" } },
	});
	return { db, auth };
}

const stored = async (db: TestDb) => {
	const [row] = await db.select().from(schema.account).where(eq(schema.account.userId, "u1"));
	if (!row) throw new Error("no account row");
	return row;
};

describe("stored OAuth tokens", () => {
	it("are encrypted at sign-in, and come back readable through better-auth", async () => {
		const { db, auth } = await setUp();
		stubGoogle({ access_token: "first-access", refresh_token: "first-refresh" });
		const jar = new CookieJar();
		expect((await googleSignIn(auth, jar)).status).toBe(302);

		const row = await stored(db);
		expect(row.accessToken).toMatch(/^[0-9a-f]{40,}$/);
		expect(row.refreshToken).toMatch(/^[0-9a-f]{40,}$/);
		const headers = new Headers({ cookie: jar.header() });
		const got = await auth.api.getAccessToken({ body: { accountId: row.id }, headers });
		expect(got.accessToken).toBe("first-access");
	});

	it("still read a plain-text row from an earlier version, and encrypt it when refreshed", async () => {
		const { db, auth } = await setUp();
		stubGoogle({ access_token: "first-access", refresh_token: "first-refresh" });
		const jar = new CookieJar();
		await googleSignIn(auth, jar);
		const headers = new Headers({ cookie: jar.header() });
		const row = await stored(db);
		const plain = { accessToken: "plain-access", refreshToken: "plain-refresh" };
		await db
			.update(schema.account)
			.set({ ...plain, accessTokenExpiresAt: new Date(Date.now() + 3600_000) })
			.where(eq(schema.account.userId, "u1"));
		const got = await auth.api.getAccessToken({ body: { accountId: row.id }, headers });
		expect(got.accessToken).toBe("plain-access");

		stubGoogle({ access_token: "second-access" });
		const refreshed = await auth.api.refreshToken({ body: { accountId: row.id }, headers });
		expect(refreshed.accessToken).toBe("second-access");
		expect((await stored(db)).accessToken).not.toContain("second");

		stubGoogle({ access_token: "third-access", refresh_token: "third-refresh" });
		await googleSignIn(auth, new CookieJar());
		expect((await stored(db)).refreshToken).toMatch(/^[0-9a-f]{40,}$/);
	});
});

import { expo } from "@better-auth/expo";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAuth } from "./create-auth";
import { type GoogleSignInOptions, googleSignIn } from "./google";
import { googleSignUpBody, socialErrorMessage } from "./google-client";
import { CONSENT_MESSAGE, INVITE_REFUSED_MESSAGE, INVITE_REQUIRED_MESSAGE } from "./signup-invite";
import { createInvite } from "./signup-invite-store";
import * as schema from "./test-fixtures/app-schema";
import { createTestDb, type TestDb } from "./test-fixtures/db";
import { CookieJar, nextClientAddress } from "./testing/http";

const BASE = "http://localhost:3000";
const LEGAL = "2026-01-01";
const EMAIL = "person@example.com";
const APP = "app.example.com";
const RELAY = { redirectURI: "https://relay.example.com/google", app: APP };
const SECRET = "test-secret-test-secret-test-secret-1234";

afterEach(() => {
	vi.unstubAllGlobals();
});

/** Google's token endpoint; returns the bodies it was sent. */
function stubGoogle({ verified = true } = {}) {
	const claims = { sub: "google-1", email: EMAIL, email_verified: verified, name: "Person" };
	const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
	const sent: URLSearchParams[] = [];
	vi.stubGlobal("fetch", async (_url: unknown, init?: { body?: unknown }) => {
		sent.push(new URLSearchParams(String(init?.body)));
		return Response.json({
			access_token: "access",
			id_token: `${part({ alg: "none" })}.${part(claims)}.x`,
			expires_in: 3600,
			token_type: "Bearer",
		});
	});
	return sent;
}

type Instance = { handler: (request: Request) => Promise<Response> };
type Setup = {
	relay?: GoogleSignInOptions["relay"];
	open?: boolean;
	legal?: string;
	verify?: boolean;
	/** Collects the verification links the app emails. */
	emails?: string[];
};

/** A plain better-auth app, wired the way the README says. */
function plainApp(db: TestDb, setup: Setup = {}) {
	const { relay, open = true, legal = LEGAL, verify = true, emails = [] } = setup;
	const google = googleSignIn({
		clientId: "id",
		clientSecret: "client-secret",
		legalVersion: legal,
		requireEmailVerification: verify,
		relay,
		isSignupAllowed: () => open,
	});
	return betterAuth({
		database: drizzleAdapter(db, { provider: "pg", schema: schema }),
		secret: SECRET,
		baseURL: BASE,
		trustedOrigins: ["myapp://"],
		emailAndPassword: { enabled: true, requireEmailVerification: verify },
		emailVerification: {
			sendOnSignIn: true,
			sendVerificationEmail: async ({ url }) => {
				emails.push(url);
			},
		},
		socialProviders: google.socialProviders,
		account: google.account,
		user: { additionalFields: { ...google.userFields } },
		plugins: [...google.plugins, expo()],
	});
}

function packageApp(db: TestDb, setup: Setup = {}) {
	const { relay, open = true, legal = LEGAL, verify, emails = [] } = setup;
	return createAuth({
		db,
		secret: SECRET,
		baseURL: BASE,
		legalVersion: legal,
		signupEnabled: open,
		requireTwoFactor: false,
		requireEmailVerification: verify,
		sendEmail: async ({ url }) => {
			emails.push(url);
		},
		nextCookies: false,
		plugins: [expo()],
		social: { google: { clientId: "id", clientSecret: "client-secret", relay } },
	});
}

async function send(auth: Instance, path: string, jar: CookieJar, body?: object) {
	const response = await auth.handler(
		new Request(`${BASE}/api/auth${path}`, {
			...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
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
}

const SIGN_IN = { provider: "google", callbackURL: "/dashboard", errorCallbackURL: "/sign-in" };
const SIGN_UP = googleSignUpBody({
	legalVersion: LEGAL,
	callbackURL: "/dashboard",
	errorCallbackURL: "/sign-up",
});

/** The redirect out. */
async function start(auth: Instance, jar: CookieJar, body: object, path = "/sign-in/social") {
	const response = await send(auth, path, jar, body);
	expect(response.status).toBe(200);
	const url = new URL(((await response.json()) as { url: string }).url);
	return { url, state: url.searchParams.get("state") ?? "" };
}

/** Google's answer, as the app gets it: the relay has taken the prefix off. */
async function callback(auth: Instance, jar: CookieJar, state: string) {
	const response = await send(auth, `/callback/google?code=abc&state=${state}`, jar);
	expect(response.status).toBe(302);
	return new URL(response.headers.get("location") ?? "", BASE);
}

async function roundTrip(auth: Instance, jar: CookieJar, body: object, path?: string) {
	const { state } = await start(auth, jar, body, path);
	return callback(auth, jar, state.replace(`${APP}~`, ""));
}

const users = (db: TestDb) => db.select().from(schema.user);

describe.each([
	["googleSignIn() on a plain better-auth app", plainApp],
	["createAuth()", packageApp],
])("%s", (_name, build) => {
	it("never creates an account from the sign-in page", async () => {
		const db = await createTestDb();
		stubGoogle();
		const jar = new CookieJar();
		const landed = await roundTrip(build(db), jar, SIGN_IN);
		expect(landed.pathname).toBe("/sign-in");
		expect(landed.searchParams.get("error")).toBe("signup_disabled");
		expect(socialErrorMessage("signup_disabled")).toContain("sign-up page");
		expect(await users(db)).toEqual([]);
		expect(jar.has("session_token")).toBe(false);
	});

	it("refuses a sign-up without the current Terms before Google", async () => {
		const db = await createTestDb();
		const auth = build(db);
		for (const additionalData of [undefined, { legalAcceptedVersion: "old" }]) {
			const response = await send(auth, "/sign-in/social", new CookieJar(), {
				...SIGN_UP,
				additionalData,
			});
			expect(response.status).toBe(400);
			expect(await response.json()).toMatchObject({ message: CONSENT_MESSAGE });
		}
	});

	it("records the version and time of a completed sign-up", async () => {
		const db = await createTestDb();
		stubGoogle();
		const before = Date.now() - 1000;
		const landed = await roundTrip(build(db), new CookieJar(), SIGN_UP);
		expect(landed.pathname).toBe("/dashboard");
		const [person] = await users(db);
		expect(person).toMatchObject({ email: EMAIL, legalAcceptedVersion: LEGAL });
		expect(person?.legalAcceptedAt?.getTime()).toBeGreaterThan(before);
	});

	it("refuses the account when the Terms changed while the person was at Google", async () => {
		const db = await createTestDb();
		stubGoogle();
		const jar = new CookieJar();
		const { state } = await start(build(db), jar, SIGN_UP);
		const later = build(db, { legal: "2027-01-01" });
		const landed = await callback(later, jar, state);
		expect(landed.pathname).toBe("/sign-up");
		expect(landed.searchParams.get("error")).toBe("terms_not_accepted");
		expect(socialErrorMessage("terms_not_accepted")).toContain("Terms");
		expect(await users(db)).toEqual([]);
		expect(jar.has("session_token")).toBe(false);
	});

	it("keeps closed sign-up closed", async () => {
		const db = await createTestDb();
		// createAuth() lets a new install's first account in, so there is one already.
		await db
			.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com", emailVerified: true });
		const response = await send(
			build(db, { open: false }),
			"/sign-in/social",
			new CookieJar(),
			SIGN_UP,
		);
		expect(response.status).toBe(403);
		expect(await response.json()).toMatchObject({ message: INVITE_REQUIRED_MESSAGE });
	});

	it("links only to a verified local email", async () => {
		for (const verified of [false, true]) {
			const db = await createTestDb();
			stubGoogle();
			await db
				.insert(schema.user)
				.values({ id: "u1", name: "Person", email: EMAIL, emailVerified: verified });
			const landed = await roundTrip(build(db), new CookieJar(), SIGN_IN);
			expect(landed.searchParams.get("error")).toBe(verified ? null : "account_not_linked");
			const linked = await db.select().from(schema.account);
			expect(linked).toHaveLength(verified ? 1 : 0);
		}
	});

	it.each([
		["a sign-up", SIGN_UP],
		["a later sign-in", SIGN_IN],
	])("gives no session on %s while the address is unverified", async (name, body) => {
		const db = await createTestDb();
		stubGoogle({ verified: false });
		const emails: string[] = [];
		const auth = build(db, { emails });
		if (body === SIGN_IN) await roundTrip(auth, new CookieJar(), SIGN_UP);
		emails.length = 0;
		const jar = new CookieJar();
		const landed = await roundTrip(auth, jar, body);
		expect(landed.searchParams.get("error"), name).toBe("email_not_verified");
		expect(landed.pathname).toBe(body.errorCallbackURL);
		expect(jar.has("session_token")).toBe(false);
		expect(await db.select().from(schema.session)).toEqual([]);
		expect(emails).toHaveLength(1);
		expect(socialErrorMessage("email_not_verified")).toContain("verification link");

		// Opening the emailed link lets the same Google account in.
		const link = new URL(emails[0] ?? "");
		await send(auth, `${link.pathname.replace("/api/auth", "")}${link.search}`, new CookieJar());
		expect((await roundTrip(auth, jar, SIGN_IN)).pathname).toBe("/dashboard");
		expect(jar.has("session_token")).toBe(true);
	});

	it("lets an unverified address in when the app doesn't require verification", async () => {
		const db = await createTestDb();
		stubGoogle({ verified: false });
		const jar = new CookieJar();
		const landed = await roundTrip(build(db, { verify: false }), jar, SIGN_UP);
		expect(landed.pathname).toBe("/dashboard");
		expect(jar.has("session_token")).toBe(true);
	});

	it("doesn't let /update-user change the consent", async () => {
		const db = await createTestDb();
		stubGoogle();
		const auth = build(db);
		const jar = new CookieJar();
		await roundTrip(auth, jar, SIGN_UP);
		const response = await send(auth, "/update-user", jar, { legalAcceptedVersion: "other" });
		expect(response.status).toBe(400);
		expect((await users(db))[0]?.legalAcceptedVersion).toBe(LEGAL);
	});

	it("without a relay, gives Google the app's own callback and a plain state", async () => {
		const db = await createTestDb();
		const sent = stubGoogle();
		const auth = build(db);
		const jar = new CookieJar();
		const { url, state } = await start(auth, jar, SIGN_UP);
		expect(url.searchParams.get("redirect_uri")).toBe(`${BASE}/api/auth/callback/google`);
		expect(state).not.toContain("~");
		await callback(auth, jar, state);
		expect(sent[0]?.get("redirect_uri")).toBe(`${BASE}/api/auth/callback/google`);
	});

	it("with a relay, sends its address both times and names the app in state", async () => {
		const db = await createTestDb();
		const sent = stubGoogle();
		const auth = build(db, { relay: RELAY });
		const jar = new CookieJar();
		for (const body of [SIGN_IN, SIGN_UP]) {
			const { url, state } = await start(auth, jar, body);
			expect(url.searchParams.get("redirect_uri")).toBe(RELAY.redirectURI);
			expect(state.split("~")).toEqual([APP, expect.stringMatching(/^[\w-]{32}$/)]);
		}
		const landed = await roundTrip(auth, jar, SIGN_UP);
		expect(landed.pathname).toBe("/dashboard");
		expect(sent[0]?.get("redirect_uri")).toBe(RELAY.redirectURI);

		// Account linking builds its URL on another route.
		const linking = await start(auth, jar, { ...SIGN_IN }, "/link-social");
		expect(linking.url.searchParams.get("redirect_uri")).toBe(RELAY.redirectURI);
		expect(linking.state.startsWith(`${APP}~`)).toBe(true);
	});

	it("with a relay, refuses a prefixed, made-up or other-app state", async () => {
		const db = await createTestDb();
		const sent = stubGoogle();
		const auth = build(db, { relay: RELAY });
		const other = build(await createTestDb(), { relay: { ...RELAY, app: "other.example.com" } });
		const jar = new CookieJar();
		const mine = await start(auth, jar, SIGN_UP);
		const theirs = await start(other, new CookieJar(), SIGN_UP);
		for (const state of [mine.state, theirs.state, theirs.state.split("~")[1] ?? "", "made-up"]) {
			const landed = await callback(auth, jar, state);
			expect(landed.searchParams.get("error")).toBeTruthy();
		}
		expect(sent).toEqual([]);
		expect(await users(db)).toEqual([]);
	});

	it("with a relay, still signs in a native app sent through the Expo proxy", async () => {
		const db = await createTestDb();
		stubGoogle();
		const auth = build(db, { relay: RELAY });
		const { url, state } = await start(auth, new CookieJar(), SIGN_UP);
		// The system browser: none of the app's cookies.
		const browser = new CookieJar();
		const proxied = await send(
			auth,
			`/expo-authorization-proxy?authorizationURL=${encodeURIComponent(url.href)}`,
			browser,
		);
		expect(proxied.status).toBe(302);
		const landed = await callback(auth, browser, state.replace(`${APP}~`, ""));
		expect(landed.pathname).toBe("/dashboard");
		expect(await users(db)).toHaveLength(1);
	});
});

describe("an invitation spent while the person was at Google", () => {
	it("comes back to the sign-up page with a code", async () => {
		const db = await createTestDb();
		stubGoogle();
		await db
			.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com", emailVerified: true });
		const invite = await createInvite(db, { expiresAt: new Date(Date.now() + 60_000) });
		const auth = packageApp(db, { open: false });
		const jar = new CookieJar();
		const { state } = await start(auth, jar, {
			...SIGN_UP,
			additionalData: { legalAcceptedVersion: LEGAL, inviteCode: invite.code },
		});
		await db.update(schema.signupInvite).set({ usedAt: new Date() });
		const landed = await callback(auth, jar, state);
		expect(landed.pathname).toBe("/sign-up");
		expect(landed.searchParams.get("error")).toBe("invite_refused");
		expect(socialErrorMessage("invite_refused")).toBe(INVITE_REFUSED_MESSAGE);
		expect(await users(db)).toHaveLength(1);
		expect(jar.has("session_token")).toBe(false);
	});
});

describe("setup that is refused", () => {
	const options = {
		clientId: "id",
		clientSecret: "secret",
		requireEmailVerification: true,
		legalVersion: LEGAL,
		isSignupAllowed: () => true,
	};

	it.each([
		[{ redirectURI: "http://relay.example.com/google", app: APP }, "https"],
		[{ redirectURI: "/google", app: APP }, "absolute"],
		[{ redirectURI: RELAY.redirectURI, app: `https://${APP}` }, "bare host"],
		[{ redirectURI: RELAY.redirectURI, app: `${APP}/path` }, "bare host"],
		[{ redirectURI: RELAY.redirectURI, app: `${APP}:8080` }, "bare host"],
		[{ redirectURI: RELAY.redirectURI, app: "a~b.example.com" }, "bare host"],
		[{ redirectURI: RELAY.redirectURI, app: "" }, "bare host"],
	])("a relay of %o", async (relay, why) => {
		expect(() => googleSignIn({ ...options, relay })).toThrow(why);
		const db = await createTestDb();
		expect(() => packageApp(db, { relay })).toThrow(why);
	});

	it("allows an http relay on localhost", () => {
		const relay = { redirectURI: "http://localhost:8787/google", app: APP };
		expect(() => googleSignIn({ ...options, relay })).not.toThrow();
	});

	it("needs a say on email verification", () => {
		expect(() =>
			googleSignIn({ ...options, requireEmailVerification: undefined as never }),
		).toThrow("requireEmailVerification");
	});

	it("needs a sign-up switch", () => {
		expect(() => googleSignIn({ ...options, isSignupAllowed: undefined as never })).toThrow(
			"isSignupAllowed",
		);
	});

	it("refuses an app whose user model would drop the consent", async () => {
		const google = googleSignIn(options);
		const auth = betterAuth({
			database: drizzleAdapter(await createTestDb(), { provider: "pg", schema }),
			secret: SECRET,
			baseURL: BASE,
			socialProviders: google.socialProviders,
			plugins: google.plugins,
		});
		await expect(auth.$context).rejects.toThrow("userFields");
	});

	it("registers no provider without both credentials", () => {
		expect(googleSignIn({ ...options, clientSecret: undefined }).socialProviders).toEqual({});
	});
});

describe("socialErrorMessage", () => {
	it("says nothing without a code, and something general for one it doesn't know", () => {
		expect(socialErrorMessage(null)).toBeNull();
		expect(socialErrorMessage("constructor")).toBe("Google sign-in didn't work. Try again.");
	});
});

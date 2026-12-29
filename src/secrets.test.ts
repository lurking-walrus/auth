import { describe, expect, it } from "vitest";
import { type CreateAuthOptions, createAuth } from "./create-auth";
import { createTestDb, type TestDb } from "./test-fixtures/db";
import { authPost, CookieJar, secretOfTotpUri, totp } from "./testing/http";

const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple 9";
const EMAIL = "person@example.com";
const OLD = "old-secret-old-secret-old-secret-0001";
const NEW = "new-secret-new-secret-new-secret-0002";
const NEWER = "newer-secret-newer-secret-newer-00003";

type Secrets = Pick<CreateAuthOptions, "secret" | "secrets">;

const build = (db: TestDb, secrets: Secrets) =>
	createAuth({
		db,
		...secrets,
		baseURL: BASE,
		legalVersion: "2026-01-01",
		signupEnabled: true,
		requireEmailVerification: false,
		nextCookies: false,
		sendEmail: async () => {},
	});
type App = ReturnType<typeof build>;

const post = (auth: App, path: string, body: object, jar?: CookieJar) =>
	authPost(auth, path, body, { baseURL: BASE, jar });

async function enrol(auth: App) {
	const jar = new CookieJar();
	await post(
		auth,
		"/sign-up/email",
		{ email: EMAIL, password: PASSWORD, name: "P", legalAcceptedVersion: "2026-01-01" },
		jar,
	);
	const enabled = await post(auth, "/two-factor/enable", { password: PASSWORD }, jar);
	const { totpURI, backupCodes } = (await enabled.json()) as {
		totpURI: string;
		backupCodes: string[];
	};
	const secret = secretOfTotpUri(totpURI);
	expect((await post(auth, "/two-factor/verify-totp", { code: totp(secret) }, jar)).status).toBe(
		200,
	);
	return { jar, secret, backupCodes };
}

/** The password, then the second factor. Answers the second step's status. */
async function signIn(auth: App, path: string, code: string) {
	const jar = new CookieJar();
	const first = await post(auth, "/sign-in/email", { email: EMAIL, password: PASSWORD }, jar);
	expect(await first.json()).toMatchObject({ twoFactorRedirect: true });
	const second = await post(auth, path, { code }, jar);
	return { status: second.status, jar };
}

const session = (auth: App, jar: CookieJar) =>
	auth.api.getSession({ headers: new Headers({ cookie: jar.header() }) });

describe("secret rotation", () => {
	it("keeps an authenticator and backup codes enrolled under the old secret working", async () => {
		const db = await createTestDb();
		const enrolled = await enrol(build(db, { secret: OLD }));
		const rotated = build(db, { secret: OLD, secrets: [{ version: 1, value: NEW }] });

		// Sessions are signed with the current secret, so everyone signs in again.
		expect(await session(rotated, enrolled.jar)).toBeNull();
		const byApp = await signIn(rotated, "/two-factor/verify-totp", totp(enrolled.secret));
		expect(byApp.status).toBe(200);
		const [first = "", second = ""] = enrolled.backupCodes;
		const byBackup = await signIn(rotated, "/two-factor/verify-backup-code", first);
		expect(byBackup.status).toBe(200);
		// The package's own decryption, too.
		const deleted = await post(
			rotated,
			"/account/delete",
			{ confirm: "DELETE", password: PASSWORD, code: second },
			byApp.jar,
		);
		expect(deleted.status).toBe(200);
	});

	it("keeps one enrolled under an earlier version working at the next rotation", async () => {
		const db = await createTestDb();
		const { secret } = await enrol(
			build(db, { secret: OLD, secrets: [{ version: 1, value: NEW }] }),
		);
		const rotated = build(db, {
			secret: OLD,
			secrets: [
				{ version: 2, value: NEWER },
				{ version: 1, value: NEW },
			],
		});
		expect((await signIn(rotated, "/two-factor/verify-totp", totp(secret))).status).toBe(200);
	});

	it("is what keeps it working: swapping `secret` alone does not", async () => {
		const db = await createTestDb();
		const { secret } = await enrol(build(db, { secret: OLD }));
		const swapped = build(db, { secret: NEW });
		expect((await signIn(swapped, "/two-factor/verify-totp", totp(secret))).status).not.toBe(200);
	});
});

describe("secret length", () => {
	const db = {} as TestDb;
	const short = "x".repeat(31);
	const long = "x".repeat(32);

	it("refuses a signing secret under 32 characters", () => {
		expect(() => build(db, { secret: "12345" })).toThrow("32 characters");
		expect(() => build(db, { secret: short })).toThrow("32 characters");
		expect(() => build(db, { secret: long, secrets: [{ version: 1, value: short }] })).toThrow(
			"first entry of `secrets`",
		);
	});

	it("takes 32, and a short older key that only decrypts", async () => {
		const real = await createTestDb();
		expect(() => build(real, { secret: long })).not.toThrow();
		expect(() =>
			build(real, { secret: "old", secrets: [{ version: 1, value: long }] }),
		).not.toThrow();
		const older = [
			{ version: 2, value: long },
			{ version: 1, value: "old" },
		];
		expect(() => build(real, { secret: long, secrets: older })).not.toThrow();
	});

	it("refuses a malformed list at once, not at the first request", () => {
		expect(() => build(db, { secret: long, secrets: [] })).toThrow("at least one");
		expect(() => build(db, { secret: long, secrets: [{ version: -1, value: long }] })).toThrow(
			"version",
		);
		expect(() => build(db, { secret: long, secrets: [{ version: 1.5, value: long }] })).toThrow(
			"version",
		);
		const twice = [
			{ version: 1, value: long },
			{ version: 1, value: long },
		];
		expect(() => build(db, { secret: long, secrets: twice })).toThrow("own `version`");
	});
});

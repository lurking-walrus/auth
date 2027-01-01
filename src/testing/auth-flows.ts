/**
 * The auth-flow checks an app runs in its own suite, against its own `createAuth()` options
 * and its own migrated schema, so a new version of this package (or a change to the app's
 * options) that weakens sign-in fails the app's tests before it merges:
 *
 *   defineAuthFlowSuite({
 *     createDb: () => createTestDb({ schema, migrationsFolder: "drizzle" }),
 *     build: (overrides) => createAuth({ ...authOptions(), ...overrides }),
 *     legalVersion: LEGAL_VERSION,
 *     baseURL: "http://localhost:3000",
 *   });
 *
 * `build` must apply every override: they turn the switches each check needs (sign-up open
 * or closed, two-factor required or not) and capture the emails. It returns the better-auth
 * instance itself, not a wrapper around its handler.
 *
 * Because the overrides replace the app's own switches, they say nothing about what the app
 * runs with. Pass `app` to check that: the real auth object and the policy it is meant to have.
 *
 *     app: { auth, policy: { signupEnabled: false, requireTwoFactor: true } },
 *
 * An app that passes `twoFactor: false` or `accountDeletion: false` to `createAuth()` says so
 * here too, and the checks for what is left out become checks that it is left out.
 */
import { eq } from "drizzle-orm";
import type { PgDatabase } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import type { AuthEmail } from "../create-auth";
import type { DatabaseSource } from "../database";
import { type AuthPolicy, authPolicyOf } from "../policy";
import type { RateLimitOptions } from "../rate-rules";
import * as schema from "../schema";
import { createInvite } from "../signup-invite-store";
import { type AuthHandler, authPost, CookieJar, secretOfTotpUri, totp } from "./http";

export type AuthFlowOverrides = {
	db: DatabaseSource;
	signupEnabled: boolean;
	requireTwoFactor: boolean;
	requireEmailVerification: boolean;
	/** The package's own limits, whatever the app turned off or changed, so they are checked. */
	rateLimit?: RateLimitOptions;
	sendEmail: (email: AuthEmail) => Promise<void>;
};

export type AuthFlowSuiteOptions = {
	// biome-ignore lint/suspicious/noExplicitAny: any Drizzle Postgres database.
	createDb: () => Promise<PgDatabase<any, any>>;
	build: (overrides: AuthFlowOverrides) => AuthHandler;
	legalVersion: string;
	baseURL: string;
	/** A password the policy accepts. */
	password?: string;
	/** Where better-auth is mounted. Default "/api/auth". */
	basePath?: string;
	/** False when the app passes `twoFactor: false`. Default true. */
	twoFactor?: boolean;
	/** False when the app passes `accountDeletion: false`. Default true. */
	accountDeletion?: boolean;
	/**
	 * The app's real auth object, built without any override, and the policy it is meant to
	 * have. Fails when `createAuth()` built it differently, or didn't build it.
	 */
	app?: { auth: unknown; policy: AuthPolicy };
};

/** What the suite reads of better-auth's context, to have it check origins under test. */
type OriginContext = {
	baseURL: string;
	skipOriginCheck: boolean | string[];
	options: { advanced?: { disableOriginCheck?: unknown } };
};

/**
 * better-auth skips its origin and CSRF checks under a test runner unless the options say
 * otherwise. This puts an instance that left them unset back to what it does in production,
 * and returns the origin it was built for.
 */
async function checkOriginsAsInProduction(auth: AuthHandler): Promise<string | undefined> {
	const context = await (auth as { $context?: Promise<OriginContext> }).$context;
	if (!context) return undefined;
	if (context.options.advanced?.disableOriginCheck === undefined) context.skipOriginCheck = false;
	return context.baseURL ? new URL(context.baseURL).origin : undefined;
}

export function defineAuthFlowSuite(options: AuthFlowSuiteOptions): void {
	const PASSWORD = options.password ?? "correct horse battery staple 9";
	const { legalVersion, baseURL } = options;
	const twoFactor = options.twoFactor !== false;
	const deletion = options.accountDeletion !== false;

	async function setup(switches: { signupEnabled?: boolean; requireTwoFactor?: boolean } = {}) {
		const db = await options.createDb();
		const emails: AuthEmail[] = [];
		const build = () =>
			options.build({
				db,
				signupEnabled: switches.signupEnabled ?? false,
				requireTwoFactor: switches.requireTwoFactor ?? false,
				requireEmailVerification: false,
				rateLimit: { enabled: true },
				sendEmail: async (email) => {
					emails.push(email);
				},
			});
		const auth = build();
		const post = (
			path: string,
			body: object,
			jar?: CookieJar,
			extra: { from?: string; headers?: Record<string, string>; on?: AuthHandler } = {},
		) =>
			authPost(extra.on ?? auth, path, body, {
				baseURL,
				jar,
				from: extra.from,
				headers: extra.headers,
				basePath: options.basePath,
			});
		const signUp = (email: string, extra: object = {}, jar = new CookieJar()) =>
			post(
				"/sign-up/email",
				{
					email,
					password: PASSWORD,
					name: "Someone",
					legalAcceptedVersion: legalVersion,
					...extra,
				},
				jar,
			);
		const users = async () => (await db.select().from(schema.user)).map((u) => u.email);
		return { db, auth, build, post, signUp, users, emails };
	}

	async function enrol(ctx: Awaited<ReturnType<typeof setup>>, jar: CookieJar) {
		const enabled = await ctx.post("/two-factor/enable", { password: PASSWORD }, jar);
		expect(enabled.status).toBe(200);
		const { totpURI, backupCodes } = (await enabled.json()) as {
			totpURI: string;
			backupCodes: string[];
		};
		const secret = secretOfTotpUri(totpURI);
		expect((await ctx.post("/two-factor/verify-totp", { code: totp(secret) }, jar)).status).toBe(
			200,
		);
		return { secret, backupCodes };
	}

	describe("@kornorg/auth sign-in flows", () => {
		it("lets a new install's first account sign up, then needs an invitation", async () => {
			const ctx = await setup();
			expect((await ctx.signUp("owner@example.com")).status).toBe(200);
			const refused = await ctx.signUp("stranger@example.com");
			expect(refused.status).toBe(403);
			expect(await ctx.users()).toEqual(["owner@example.com"]);
		});

		it("spends an invitation once, and only for its address", async () => {
			const ctx = await setup();
			await ctx.signUp("owner@example.com");
			const later = new Date(Date.now() + 86_400_000);
			const open = await createInvite(ctx.db, { expiresAt: later });
			expect((await ctx.signUp("a@example.com", { inviteCode: open.code })).status).toBe(200);
			expect((await ctx.signUp("b@example.com", { inviteCode: open.code })).status).toBe(403);
			const bound = await createInvite(ctx.db, { email: "C@Example.com", expiresAt: later });
			expect((await ctx.signUp("d@example.com", { inviteCode: bound.code })).status).toBe(403);
			expect((await ctx.signUp("c@example.com", { inviteCode: bound.code })).status).toBe(200);
		});

		it("refuses a sign-up without the current Terms, even when sign-up is open", async () => {
			const ctx = await setup({ signupEnabled: true });
			const response = await ctx.signUp("a@example.com", { legalAcceptedVersion: "old" });
			expect(response.status).toBe(400);
			expect(await ctx.users()).toEqual([]);
		});

		it("enforces the password policy on the server, on sign-up and on reset", async () => {
			const ctx = await setup({ signupEnabled: true });
			expect((await ctx.signUp("weak@example.com", { password: "iloveyou1234" })).status).toBe(400);
			expect((await ctx.signUp("owner@example.com")).status).toBe(200);
			await ctx.post("/request-password-reset", {
				email: "owner@example.com",
				redirectTo: "/reset-password",
			});
			const link = ctx.emails.find((e) => e.kind === "reset-password");
			expect(link).toBeDefined();
			const token = new URL(link?.url ?? "http://x/").pathname.split("/").pop() ?? "";
			const weak = await ctx.post("/reset-password", { token, newPassword: "iloveyou1234" });
			expect(weak.status).toBe(400);
		});

		it("records when the Terms were accepted itself, and keeps that through a profile update", async () => {
			const ctx = await setup({ signupEnabled: true });
			const jar = new CookieJar();
			const started = Date.now() - 1000;
			const sent = { legalAcceptedAt: "2000-01-01T00:00:00.000Z" };
			expect((await ctx.signUp("a@example.com", sent, jar)).status).toBe(200);
			const read = async () => (await ctx.db.select().from(schema.user))[0];
			const accepted = await read();
			expect(accepted?.legalAcceptedAt?.getTime()).toBeGreaterThan(started);
			for (const change of [{ legalAcceptedVersion: "other" }, sent]) {
				expect((await ctx.post("/update-user", change, jar)).status).toBe(400);
			}
			expect((await ctx.post("/update-user", { name: "Renamed" }, jar)).status).toBe(200);
			expect(await read()).toMatchObject({
				name: "Renamed",
				legalAcceptedVersion: legalVersion,
				legalAcceptedAt: accepted?.legalAcceptedAt,
			});
		});

		it("a password change signs out the account's other sessions", async () => {
			const ctx = await setup({ signupEnabled: true });
			const jar = new CookieJar();
			const other = new CookieJar();
			const email = "a@example.com";
			expect((await ctx.signUp(email, {}, jar)).status).toBe(200);
			expect((await ctx.post("/sign-in/email", { email, password: PASSWORD }, other)).status).toBe(
				200,
			);
			const changed = await ctx.post(
				"/change-password",
				{
					currentPassword: PASSWORD,
					newPassword: "a brand new passphrase 42",
					revokeOtherSessions: false,
				},
				jar,
			);
			expect(changed.status).toBe(200);
			// The one left is the replacement this browser was just given.
			expect(await ctx.db.select().from(schema.session)).toHaveLength(1);
			expect((await ctx.post("/update-user", { name: "Here" }, jar)).status).toBe(200);
			expect((await ctx.post("/update-user", { name: "There" }, other)).status).toBe(401);
		});

		it("refuses a request from another origin, even with a valid session cookie", async () => {
			const ctx = await setup({ signupEnabled: true });
			const ownOrigin = (await checkOriginsAsInProduction(ctx.auth)) ?? new URL(baseURL).origin;
			const jar = new CookieJar();
			expect((await ctx.signUp("a@example.com", {}, jar)).status).toBe(200);
			const rename = (name: string, origin: string) =>
				ctx.post("/update-user", { name }, jar, { headers: { origin } });
			for (const origin of ["https://elsewhere.invalid", "http://elsewhere.invalid"]) {
				expect((await rename("Forged", origin)).status, `accepted a request from ${origin}`).toBe(
					403,
				);
			}
			expect((await ctx.db.select().from(schema.user)).map((u) => u.name)).toEqual(["Someone"]);
			// The same request from the app's own origin works, so the refusals were about origin.
			expect((await rename("Renamed", ownOrigin)).status).toBe(200);
		});

		const { app } = options;
		if (app) {
			it("the app's real auth object has the policy it is meant to have", () => {
				expect(authPolicyOf(app.auth), "null means createAuth() didn't build this object").toEqual(
					app.policy,
				);
			});
		}

		it("never lets anyone set their own role", async () => {
			const ctx = await setup({ signupEnabled: true });
			expect((await ctx.signUp("c@example.com", { role: "admin" })).status).toBe(200);
			const jar = new CookieJar();
			await ctx.signUp("d@example.com", {}, jar);
			expect((await ctx.post("/update-user", { role: "admin" }, jar)).status).toBe(400);
			const rows = await ctx.db.select().from(schema.user);
			expect(rows.map((u) => u.role)).toEqual(["user", "user"]);
		});

		it("counts sign-in attempts in the database, so every instance shares one budget", async () => {
			const ctx = await setup({ signupEnabled: true });
			const second = ctx.build();
			const statuses: number[] = [];
			for (let i = 0; i < 6; i++) {
				const response = await ctx.post(
					"/sign-in/email",
					{ email: "a@example.com", password: "wrong password here 123" },
					undefined,
					{ from: "192.0.2.7", on: i % 2 === 0 ? ctx.auth : second },
				);
				statuses.push(response.status);
			}
			expect(statuses.slice(0, 5)).not.toContain(429);
			expect(statuses[5]).toBe(429);
		});

		it("a password reset signs the account out everywhere", async () => {
			const ctx = await setup({ signupEnabled: true });
			expect((await ctx.signUp("owner@example.com")).status).toBe(200);
			const signIn = () =>
				ctx.post("/sign-in/email", { email: "owner@example.com", password: PASSWORD });
			expect((await signIn()).status).toBe(200);
			expect((await ctx.db.select().from(schema.session)).length).toBe(2);
			await ctx.post("/request-password-reset", {
				email: "owner@example.com",
				redirectTo: "/reset-password",
			});
			const link = ctx.emails.find((e) => e.kind === "reset-password");
			const token = new URL(link?.url ?? "http://x/").pathname.split("/").pop() ?? "";
			const reset = await ctx.post("/reset-password", {
				token,
				newPassword: "a brand new passphrase 42",
			});
			expect(reset.status).toBe(200);
			expect(await ctx.db.select().from(schema.session)).toEqual([]);
		});

		if (twoFactor) {
			it("two-factor: on only after a code, then a challenge with no trusted devices or emailed codes", async () => {
				const ctx = await setup({ signupEnabled: true, requireTwoFactor: true });
				const jar = new CookieJar();
				expect((await ctx.signUp("b@example.com", {}, jar)).status).toBe(200);
				const { secret } = await enrol(ctx, jar);
				const [u] = await ctx.db
					.select()
					.from(schema.user)
					.where(eq(schema.user.email, "b@example.com"));
				expect(u?.twoFactorEnabled).toBe(true);

				const fresh = new CookieJar();
				const signIn = await ctx.post(
					"/sign-in/email",
					{ email: "b@example.com", password: PASSWORD },
					fresh,
				);
				expect(await signIn.json()).toMatchObject({ twoFactorRedirect: true });
				expect(fresh.has("session_token")).toBe(false);
				expect((await ctx.post("/two-factor/send-otp", {}, fresh)).status).toBe(400);
				const trusted = await ctx.post(
					"/two-factor/verify-totp",
					{ code: totp(secret), trustDevice: true },
					fresh,
				);
				expect(trusted.status).toBe(400);
				expect(fresh.has("session_token")).toBe(false);
				const done = await ctx.post("/two-factor/verify-totp", { code: totp(secret) }, fresh);
				expect(done.status).toBe(200);
				expect(fresh.has("session_token")).toBe(true);
				expect((await ctx.post("/two-factor/disable", { password: PASSWORD }, fresh)).status).toBe(
					400,
				);
			});
		} else {
			it("two-factor off: no routes, and an account that has it on can't sign in", async () => {
				const ctx = await setup({ signupEnabled: true });
				const jar = new CookieJar();
				const email = "b@example.com";
				expect((await ctx.signUp(email, {}, jar)).status).toBe(200);
				const enable = await ctx.post("/two-factor/enable", { password: PASSWORD }, jar);
				expect(enable.status).toBe(404);
				await ctx.db
					.update(schema.user)
					.set({ twoFactorEnabled: true })
					.where(eq(schema.user.email, email));
				const fresh = new CookieJar();
				const refused = await ctx.post("/sign-in/email", { email, password: PASSWORD }, fresh);
				expect(refused.status).toBe(403);
				expect(fresh.has("session_token")).toBe(false);
			});
		}

		if (deletion) {
			it("deletes an account only with DELETE, the password and the code, never by token", async () => {
				const ctx = await setup({ signupEnabled: true });
				const jar = new CookieJar();
				expect((await ctx.signUp("a@example.com", {}, jar)).status).toBe(200);
				// With two-factor off there is nothing to enrol, and no code to ask for.
				const secret = twoFactor ? (await enrol(ctx, jar)).secret : null;
				// better-auth's own /delete-user stays off.
				expect((await ctx.post("/delete-user", { password: PASSWORD }, jar)).status).toBe(404);
				const code = secret ? { code: totp(secret) } : {};
				const body = { confirm: "DELETE", password: PASSWORD, ...code };
				const byToken = await ctx.post("/account/delete", body, jar, {
					headers: { authorization: "Bearer some_token" },
				});
				expect(byToken.status).toBe(403);
				expect(
					(await ctx.post("/account/delete", { ...body, confirm: "delete" }, jar)).status,
				).toBe(400);
				const wrong = secret ? { code: "000000" } : { password: "not the password 123" };
				expect((await ctx.post("/account/delete", { ...body, ...wrong }, jar)).status).toBe(403);
				expect(await ctx.users()).toEqual(["a@example.com"]);
				expect((await ctx.post("/account/delete", body, jar)).status).toBe(200);
				expect(await ctx.users()).toEqual([]);
			});
		} else {
			it("the package's account deletion is not mounted", async () => {
				const ctx = await setup({ signupEnabled: true });
				const jar = new CookieJar();
				expect((await ctx.signUp("a@example.com", {}, jar)).status).toBe(200);
				const body = { confirm: "DELETE", password: PASSWORD };
				expect((await ctx.post("/account/delete", body, jar)).status).toBe(404);
				expect((await ctx.post("/delete-user", { password: PASSWORD }, jar)).status).toBe(404);
				expect(await ctx.users()).toEqual(["a@example.com"]);
			});
		}
	});
}

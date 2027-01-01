/** The two ways an app runs Google sign-in, a stubbed Google, and a browser to drive them. */
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { vi } from "vitest";
import { createAuth } from "../create-auth";
import { googleSignIn, type SignInMethodsOptions } from "../google";
import { googleSignUpBody } from "../google-client";
import { CookieJar, nextClientAddress } from "../testing/http";
import * as schema from "./app-schema";
import type { TestDb } from "./db";

export const BASE = "http://localhost:3000";
export const LEGAL = "2026-01-01";
export const EMAIL = "person@example.com";
export const PASSWORD = "correct horse battery staple 9";
const SECRET = "test-secret-test-secret-test-secret-1234";

/** Google's token endpoint, answering for one Google account. */
export function stubGoogle(account: { sub?: string; email?: string; verified?: boolean } = {}) {
	const { sub = "google-1", email = EMAIL, verified = true } = account;
	const claims = { sub, email, email_verified: verified, name: "Person" };
	const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
	vi.stubGlobal("fetch", async () =>
		Response.json({
			access_token: "access",
			id_token: `${part({ alg: "none" })}.${part(claims)}.x`,
			expires_in: 3600,
			token_type: "Bearer",
		}),
	);
}

export type Setup = { verify?: boolean; rules?: SignInMethodsOptions; twoFactor?: boolean };

export function plainApp(db: TestDb, setup: Setup = {}) {
	const google = googleSignIn({
		clientId: "id",
		clientSecret: "client-secret",
		legalVersion: LEGAL,
		requireEmailVerification: setup.verify ?? false,
		isSignupAllowed: () => true,
		signInMethods: setup.rules,
	});
	return betterAuth({
		database: drizzleAdapter(db, { provider: "pg", schema }),
		secret: SECRET,
		baseURL: BASE,
		emailAndPassword: { enabled: true, requireEmailVerification: setup.verify ?? false },
		socialProviders: google.socialProviders,
		account: google.account,
		user: { additionalFields: { ...google.userFields } },
		plugins: [...google.plugins],
	});
}

export function packageApp(db: TestDb, setup: Setup = {}) {
	return createAuth({
		db,
		secret: SECRET,
		baseURL: BASE,
		legalVersion: LEGAL,
		signupEnabled: true,
		requireTwoFactor: false,
		requireEmailVerification: setup.verify ?? false,
		sendEmail: async () => {},
		nextCookies: false,
		signInMethods: setup.rules,
		social: { google: { clientId: "id", clientSecret: "client-secret" } },
	});
}

export type App = { handler: (request: Request) => Promise<Response> };

export class Browser {
	jar = new CookieJar();
	/** Every `Set-Cookie` line received, to check what a cookie holds. */
	received: string[] = [];
	constructor(
		readonly app: App,
		/** A fixed client address, for the limits. Otherwise each request has its own. */
		readonly address?: string,
	) {}

	async send(path: string, body?: object) {
		const response = await this.app.handler(
			new Request(`${BASE}/api/auth${path}`, {
				...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
				headers: {
					"content-type": "application/json",
					origin: BASE,
					cookie: this.jar.header(),
					"x-forwarded-for": this.address ?? nextClientAddress(),
				},
			}),
		);
		this.received.push(...response.headers.getSetCookie());
		this.jar.take(response);
		return response;
	}

	async json<T = Record<string, unknown>>(path: string, body?: object) {
		const response = await this.send(path, body);
		return { status: response.status, body: (await response.json().catch(() => null)) as T };
	}

	/** Starts a flow and returns the URL the browser would be sent to. */
	async start(path: string, body: object) {
		const { status, body: answer } = await this.json<{ url: string }>(path, body);
		if (status !== 200) throw new Error(`${path} answered ${status}: ${JSON.stringify(answer)}`);
		return new URL(answer.url);
	}

	/** Google's answer for the flow that `url` started, as this browser receives it. */
	async land(url: URL) {
		const state = url.searchParams.get("state");
		const response = await this.send(`/callback/google?code=abc&state=${state}`);
		return new URL(response.headers.get("location") ?? "", BASE);
	}

	async google(path: string, body: object) {
		return this.land(await this.start(path, body));
	}

	signInWithGoogle() {
		return this.google("/sign-in/social", {
			provider: "google",
			callbackURL: "/dashboard",
			errorCallbackURL: "/sign-in",
		});
	}

	signUpWithGoogle() {
		return this.google(
			"/sign-in/social",
			googleSignUpBody({
				legalVersion: LEGAL,
				callbackURL: "/dashboard",
				errorCallbackURL: "/sign-up",
			}),
		);
	}

	link(extra: object = {}) {
		return {
			provider: "google",
			callbackURL: "/account",
			errorCallbackURL: "/account",
			...extra,
		};
	}

	signUp(email = EMAIL) {
		return this.send("/sign-up/email", {
			email,
			password: PASSWORD,
			name: email.split("@")[0] ?? "person",
			legalAcceptedVersion: LEGAL,
		});
	}

	signIn(email = EMAIL, password = PASSWORD) {
		return this.send("/sign-in/email", { email, password });
	}

	async pending() {
		return (
			await this.json<{ provider: string | null; hasPassword: boolean }>("/sign-in-methods/pending")
		).body;
	}

	async finish() {
		return this.json<{ provider: string | null }>("/sign-in-methods/pending/finish", {});
	}
}

export const accounts = (db: TestDb) => db.select().from(schema.account);
export const sessions = (db: TestDb) => db.select().from(schema.session);
/** Makes every session look an hour old. */
export const age = (db: TestDb) =>
	db.update(schema.session).set({ createdAt: new Date(Date.now() - 3_600_000) });

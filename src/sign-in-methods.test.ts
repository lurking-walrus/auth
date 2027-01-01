/** Who may connect, disconnect and add a password, and what can't be removed. */

import { APIError } from "better-auth/api";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signInMethodsWiringProblems } from "./link-accounts";
import { connectPromptMessage, SignInMethods } from "./sign-in-methods";
import { signInMethodsClient } from "./sign-in-methods-client";
import * as schema from "./test-fixtures/app-schema";
import { createTestDb } from "./test-fixtures/db";
import {
	accounts,
	age,
	BASE,
	Browser,
	EMAIL,
	PASSWORD,
	packageApp,
	plainApp,
	type Setup,
	sessions,
	stubGoogle,
} from "./test-fixtures/google-apps";

afterEach(() => {
	vi.unstubAllGlobals();
});

type Methods = {
	hasPassword: boolean;
	recentSignIn: boolean;
	providers: { id: string; connected: boolean; removable: boolean }[];
};

describe.each([
	["googleSignIn() on a plain better-auth app", plainApp],
	["createAuth()", packageApp],
])("%s", (_name, build) => {
	async function withPassword(options: Setup = {}) {
		const db = await createTestDb();
		stubGoogle();
		const app = build(db, options);
		const browser = new Browser(app);
		expect((await browser.signUp()).status).toBe(200);
		return { db, app, browser };
	}
	async function withBoth(options: Setup = {}) {
		const setup = await withPassword(options);
		expect((await setup.browser.google("/link-social", setup.browser.link())).search).toBe("");
		return setup;
	}
	async function withGoogleOnly(options: Setup = {}) {
		const db = await createTestDb();
		stubGoogle();
		const app = build(db, options);
		const browser = new Browser(app);
		expect((await browser.signUpWithGoogle()).pathname).toBe("/dashboard");
		return { db, app, browser };
	}
	const list = async (browser: Browser) => (await browser.json<Methods>("/sign-in-methods")).body;
	const google = async (browser: Browser) =>
		(await list(browser)).providers.find((p) => p.id === "google");

	it("needs a session for everything but the waiting check", async () => {
		const { app } = await withPassword();
		const nobody = new Browser(app);
		for (const [path, body] of [
			["/sign-in-methods", undefined],
			["/sign-in-methods/pending/finish", {}],
			["/sign-in-methods/disconnect", { provider: "google" }],
			["/sign-in-methods/password", { newPassword: PASSWORD }],
			["/link-social", nobody.link()],
		] as const) {
			expect((await nobody.send(path, body)).status, path).toBe(401);
		}
	});

	it("lists how the account signs in", async () => {
		const { browser } = await withPassword();
		expect(await list(browser)).toEqual({
			hasPassword: true,
			recentSignIn: true,
			providers: [{ id: "google", connected: false, removable: false }],
		});
	});

	it("takes the password to connect once the sign-in isn't recent", async () => {
		const { db, browser } = await withPassword();
		await age(db);
		const bare = await browser.json("/link-social", browser.link());
		expect(bare.status).toBe(403);
		expect(bare.body).toMatchObject({ code: "REAUTH_REQUIRED" });
		const wrong = await browser.json("/link-social", browser.link({ password: "not it at all" }));
		expect(wrong.body).toMatchObject({ code: "INVALID_PASSWORD" });
		const url = await browser.start("/link-social", browser.link({ password: PASSWORD }));
		expect(url.hostname).toBe("accounts.google.com");
		expect((await browser.land(url)).search).toBe("");
		// The password didn't travel with the flow.
		const kept = await db.select().from(schema.verification);
		expect(JSON.stringify(kept)).not.toContain(PASSWORD);
	});

	it("disconnects Google from an account that has a password", async () => {
		const { db, app, browser } = await withBoth();
		expect(await google(browser)).toEqual({ id: "google", connected: true, removable: true });
		await age(db);
		const bare = await browser.json("/sign-in-methods/disconnect", { provider: "google" });
		expect(bare.body).toMatchObject({ code: "REAUTH_REQUIRED" });
		const done = await browser.json("/sign-in-methods/disconnect", {
			provider: "google",
			password: PASSWORD,
		});
		expect(done.status).toBe(200);
		expect((await accounts(db)).map((a) => a.providerId)).toEqual(["credential"]);
		// Google no longer lets itself in: the address is unverified.
		const landed = await new Browser(app).signInWithGoogle();
		expect(landed.searchParams.get("error")).toBe("account_not_linked");
	});

	it("never removes the only way in", async () => {
		const { db, browser } = await withGoogleOnly();
		expect(await google(browser)).toEqual({ id: "google", connected: true, removable: false });
		const [row] = await accounts(db);
		for (const [path, body] of [
			["/sign-in-methods/disconnect", { provider: "google" }],
			["/unlink-account", { accountId: row?.id }],
		] as const) {
			const answer = await browser.json(path, body);
			expect(answer.status, path).toBe(400);
			expect(answer.body, path).toMatchObject({ code: "LAST_SIGN_IN_METHOD" });
		}
		expect(await accounts(db)).toHaveLength(1);
	});

	it("never removes a password, nor another account's sign-in method", async () => {
		const { db, app, browser } = await withBoth();
		const credential = (await accounts(db)).find((a) => a.providerId === "credential");
		const answer = await browser.json("/unlink-account", { accountId: credential?.id });
		expect(answer.body).toMatchObject({ code: "PASSWORD_CANNOT_BE_REMOVED" });
		const other = new Browser(app);
		await other.signUp("other@example.com");
		const mine = (await accounts(db)).find((a) => a.providerId === "google");
		expect((await other.send("/unlink-account", { accountId: mine?.id })).status).toBe(400);
		const none = await other.json("/sign-in-methods/disconnect", { provider: "google" });
		expect(none.body).toMatchObject({ code: "SIGN_IN_METHOD_NOT_CONNECTED" });
		expect(await accounts(db)).toHaveLength(3);
	});

	it("adds a password to a Google-only account on a recent sign-in", async () => {
		const { db, app, browser } = await withGoogleOnly();
		await age(db);
		const stale = await browser.json("/sign-in-methods/password", { newPassword: PASSWORD });
		expect(stale.body).toMatchObject({ code: "REAUTH_REQUIRED" });
		await browser.signInWithGoogle();
		const short = await browser.send("/sign-in-methods/password", { newPassword: "short" });
		expect(short.status).toBe(400);
		const added = await browser.json("/sign-in-methods/password", { newPassword: PASSWORD });
		expect(added.status).toBe(200);
		expect((await list(browser)).hasPassword).toBe(true);
		expect((await new Browser(app).signIn(EMAIL, PASSWORD)).status).toBe(200);
		expect((await google(browser))?.removable).toBe(true);
		const again = await browser.json("/sign-in-methods/password", {
			newPassword: "another long passphrase 7",
		});
		expect(again.body).toMatchObject({ code: "PASSWORD_ALREADY_SET" });
		expect((await sessions(db)).length).toBeGreaterThan(0);
	});

	it("uses the app's own recent sign-in and password rules", async () => {
		const checked: string[] = [];
		const { browser } = await withPassword({
			rules: {
				isRecentSignIn: () => false,
				checkPassword: async (_userId, password) => {
					checked.push(password);
					if (password === "locked") {
						throw new APIError("TOO_MANY_REQUESTS", { message: "Too many attempts." });
					}
					return password === "the app says yes";
				},
			},
		});
		expect((await list(browser)).recentSignIn).toBe(false);
		const locked = await browser.json("/link-social", browser.link({ password: "locked" }));
		expect(locked.status).toBe(429);
		expect((await browser.send("/link-social", browser.link({ password: PASSWORD }))).status).toBe(
			403,
		);
		const yes = browser.link({ password: "the app says yes" });
		expect((await browser.send("/link-social", yes)).status).toBe(200);
		expect(checked).toEqual(["locked", PASSWORD, "the app says yes"]);
	});

	it("passes the wiring check", async () => {
		const db = await createTestDb();
		expect(signInMethodsWiringProblems(build(db))).toEqual([]);
	});

	it("is driven by the browser helpers", async () => {
		const { db, app } = await withPassword();
		const browser = new Browser(app);
		const assigned: string[] = [];
		vi.stubGlobal("window", { location: { assign: (url: string) => assigned.push(url) } });
		await browser.signInWithGoogle();
		await browser.signIn();
		vi.stubGlobal("fetch", async (path: string, init?: { body?: string }) =>
			browser.send(path.replace("/api/auth", ""), init?.body ? JSON.parse(init.body) : undefined),
		);
		const client = signInMethodsClient();
		const urls = { callbackURL: `${BASE}/next`, errorCallbackURL: `${BASE}/account` };
		expect(await client.finishConnecting(urls)).toBe(true);
		expect(new URL(assigned[0] ?? "").searchParams.has("prompt")).toBe(false);
		expect(await client.finishConnecting(urls)).toBe(false);
		stubGoogle();
		expect((await browser.land(new URL(assigned[0] ?? ""))).pathname).toBe("/next");
		expect((await accounts(db)).map((a) => a.providerId).sort()).toEqual(["credential", "google"]);
	});
});

describe("signInMethodsWiringProblems", () => {
	it("names what an app has loosened", () => {
		expect(
			signInMethodsWiringProblems({
				options: {
					account: {
						accountLinking: {
							requireLocalEmailVerified: false,
							allowDifferentEmails: true,
							trustedProviders: ["google"],
							allowUnlinkingAll: true,
						},
					},
					emailAndPassword: { sendResetPassword: () => {} },
				},
			}),
		).toHaveLength(6);
	});
});

describe("the React pieces", () => {
	it("asks for the password only when there is one", () => {
		expect(connectPromptMessage("Acorn", { hasPassword: true })).toBe(
			"You already have an Acorn account with this email. Enter your password to connect Google.",
		);
		expect(connectPromptMessage("Notes", { hasPassword: false })).toContain("a Notes account");
	});

	it("renders on the server before it has asked", () => {
		const html = renderToStaticMarkup(createElement(SignInMethods, { callbackURL: "/account" }));
		expect(html).toContain("Loading");
	});
});

describe("limits", () => {
	it("lets the list be read 30 times a minute, and keeps every other limit", async () => {
		const db = await createTestDb();
		const browser = new Browser(packageApp(db), "192.0.2.9");
		expect((await browser.signUp()).status).toBe(200);
		const statuses = async (times: number, path: string, body?: object) => {
			const seen: number[] = [];
			for (let i = 0; i < times; i++) seen.push((await browser.send(path, body)).status);
			return seen;
		};
		expect(await statuses(31, "/sign-in-methods")).toEqual([...Array(30).fill(200), 429]);
		// Each takes a password.
		const wrong = { provider: "google", password: "not the password" };
		const tries = await statuses(11, "/sign-in-methods/disconnect", wrong);
		expect(tries.slice(0, 10)).not.toContain(429);
		expect(tries[10]).toBe(429);
		// The sign-in page's own question stays under better-auth's rule.
		expect(await statuses(4, "/sign-in-methods/pending")).toEqual([200, 200, 200, 429]);
	});
});

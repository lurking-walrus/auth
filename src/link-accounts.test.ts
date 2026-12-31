/** Connecting Google to an account that already has a password (src/link-accounts.ts). */
import { afterEach, describe, expect, it, vi } from "vitest";
import { socialErrorMessage } from "./google-client";
import * as schema from "./test-fixtures/app-schema";
import { createTestDb, type TestDb } from "./test-fixtures/db";
import {
	accounts,
	Browser,
	packageApp,
	plainApp,
	type Setup,
	sessions,
	stubGoogle,
} from "./test-fixtures/google-apps";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe.each([
	["googleSignIn() on a plain better-auth app", plainApp],
	["createAuth()", packageApp],
])("%s", (_name, build) => {
	/** An app with one password account, its address unverified, signed out. */
	async function setup(options: Setup = {}) {
		const db = await createTestDb();
		stubGoogle();
		const app = build(db, options);
		expect((await new Browser(app).signUp()).status).toBe(200);
		await db.delete(schema.session);
		return { db, app, browser: new Browser(app) };
	}
	const providers = async (db: TestDb) => (await accounts(db)).map((a) => a.providerId).sort();

	it("never links by address: the sign-in is refused and a connection waits", async () => {
		const { db, browser } = await setup();
		const landed = await browser.signInWithGoogle();
		expect(landed.pathname).toBe("/sign-in");
		expect(landed.searchParams.get("error")).toBe("account_not_linked");
		expect(landed.href).not.toContain("example.com");
		expect(await providers(db)).toEqual(["credential"]);
		expect(await sessions(db)).toEqual([]);
		expect(await browser.pending()).toEqual({ provider: "google", hasPassword: true });
		const cookie = browser.received.find((line) => line.includes("pending_link")) ?? "";
		expect(cookie).toMatch(/HttpOnly/i);
		expect(cookie).toMatch(/SameSite=Lax/i);
		expect(cookie).toMatch(/Max-Age=600/i);
		expect(decodeURIComponent(cookie)).not.toContain("person");
		// Nothing of Google's was stored for the wait.
		expect((await accounts(db)).filter((a) => a.accessToken || a.idToken)).toEqual([]);
	});

	it("says nothing to a browser that didn't complete a Google sign-in", async () => {
		const { app, browser } = await setup();
		expect(await browser.pending()).toEqual({ provider: null, hasPassword: false });
		stubGoogle({ verified: false });
		const landed = await browser.signInWithGoogle();
		expect(landed.searchParams.get("error")).toBe("account_not_linked");
		expect((await browser.pending()).provider).toBeNull();
		expect((await new Browser(app).pending()).provider).toBeNull();
	});

	it("connects after the password, without asking Google to prompt again", async () => {
		const { db, app, browser } = await setup();
		await browser.signInWithGoogle();
		expect((await browser.signIn()).status).toBe(200);
		expect((await browser.finish()).body).toEqual({ provider: "google" });
		const url = await browser.start(
			"/link-social",
			browser.link({ additionalParams: { prompt: "" } }),
		);
		expect(url.searchParams.has("prompt")).toBe(false);
		expect(url.href).not.toContain("example.com");
		expect((await browser.land(url)).pathname).toBe("/account");
		expect(await providers(db)).toEqual(["credential", "google"]);
		// Used up.
		expect((await browser.finish()).body).toEqual({ provider: null });
		const later = new Browser(app);
		expect((await later.signInWithGoogle()).pathname).toBe("/dashboard");
		expect((await later.signIn()).status).toBe(200);
	});

	it("keeps the account chooser for a connection started by hand", async () => {
		const { browser } = await setup();
		await browser.signIn();
		const url = await browser.start("/link-social", browser.link());
		expect(url.searchParams.get("prompt")).toBe("select_account");
	});

	it("starts nothing without a waiting connection, or after it expired", async () => {
		const { browser } = await setup();
		await browser.signIn();
		expect((await browser.finish()).body).toEqual({ provider: null });
		await browser.signInWithGoogle();
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(Date.now() + 11 * 60_000);
		expect((await browser.pending()).provider).toBeNull();
		expect((await browser.finish()).body).toEqual({ provider: null });
	});

	it("ignores a waiting connection that was altered", async () => {
		const { browser } = await setup();
		await browser.signInWithGoogle();
		const [name, value] = browser.jar.header().split("; ").at(-1)?.split("=") ?? [];
		expect(name).toContain("pending_link");
		browser.jar.take(
			new Response(null, {
				headers: { "set-cookie": `${name}=${value?.replace("google", "gooqle")}` },
			}),
		);
		expect((await browser.pending()).provider).toBeNull();
	});

	it("starts nothing for another account signed in on the same browser", async () => {
		const { app, browser } = await setup();
		expect((await new Browser(app).signUp("other@example.com")).status).toBe(200);
		await browser.signInWithGoogle();
		await browser.signIn("other@example.com");
		expect((await browser.finish()).body).toEqual({ provider: null });
		expect((await browser.pending()).provider).toBeNull();
	});

	it("needs a session to finish, and keeps the wait until there is one", async () => {
		const { browser } = await setup();
		await browser.signInWithGoogle();
		expect((await browser.finish()).status).toBe(401);
		expect((await browser.pending()).provider).toBe("google");
	});

	it("can't be finished from a crafted link in someone else's browser", async () => {
		const { db, app, browser: victim } = await setup();
		const attacker = new Browser(app);
		await attacker.signUp("attacker@example.com");
		stubGoogle({ sub: "attackers-google", email: "attacker@example.com" });
		const url = await attacker.start("/link-social", attacker.link());
		await victim.signIn();
		const landed = await victim.land(url);
		expect(landed.searchParams.get("error")).toBeTruthy();
		expect(await providers(db)).toEqual(["credential", "credential"]);
		// Nor without being signed in at all.
		expect((await new Browser(app).land(url)).searchParams.get("error")).toBeTruthy();
		expect(await providers(db)).toEqual(["credential", "credential"]);
	});

	it("doesn't connect once the session that started it has ended", async () => {
		const { db, browser } = await setup();
		await browser.signIn();
		const url = await browser.start("/link-social", browser.link());
		await db.delete(schema.session);
		expect((await browser.land(url)).searchParams.get("error")).toBe("unable_to_link_account");
		expect(await providers(db)).toEqual(["credential"]);
	});

	it("refuses a Google account with another address", async () => {
		const { db, browser } = await setup();
		await browser.signIn();
		stubGoogle({ email: "someone.else@example.com" });
		const landed = await browser.google("/link-social", browser.link());
		const code = landed.searchParams.get("error");
		expect(code).toBe("email_does_not_match");
		expect(socialErrorMessage(code)).toContain("different email address");
		expect(await providers(db)).toEqual(["credential"]);
	});

	it("refuses a Google address that Google hasn't verified", async () => {
		const { db, browser } = await setup();
		await browser.signIn();
		stubGoogle({ verified: false });
		const landed = await browser.google("/link-social", browser.link());
		expect(landed.searchParams.get("error")).toBe("unable_to_link_account");
		expect(await providers(db)).toEqual(["credential"]);
	});

	it("refuses a Google account that is connected to another account", async () => {
		const { db, browser } = await setup();
		await db
			.insert(schema.user)
			.values({ id: "u2", name: "Other", email: "other@example.com", emailVerified: true });
		await db.insert(schema.account).values({
			id: "a2",
			userId: "u2",
			providerId: "google",
			accountId: "google-1",
			createdAt: new Date(),
			updatedAt: new Date(),
		});
		await browser.signIn();
		const landed = await browser.google("/link-social", browser.link());
		const code = landed.searchParams.get("error");
		expect(code).toBe("account_already_linked_to_different_user");
		expect(socialErrorMessage(code)).toContain("another account");
		expect((await accounts(db)).find((a) => a.id === "a2")?.userId).toBe("u2");
	});
});

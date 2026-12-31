/**
 * Proves an app's command-line sign-in refuses every token it should, another account's
 * included, through the app's own routes (typescript-template#172).
 *
 *   defineCliAuthSuite({
 *     setup: async () => ({
 *       cli,                                  // the app's createCliAuth()
 *       db,                                   // the test database the app's modules use
 *       token: tokenRoute, revoke: revokeRoute,
 *       // A protected GET that answers with the caller's account, `/api/v1/me` say.
 *       whoami: (request) => handleApiRequest(request),
 *     }),
 *   });
 */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { pkceChallenge } from "../cli/protocol";
import type { CliAuth } from "../cli/server";
import { cliSession } from "../cli-schema";
import { user } from "../schema";
import { insertUser } from "./db";

type Route = (request: Request) => Response | Promise<Response>;

export type CliAuthHarness = {
	cli: CliAuth;
	// biome-ignore lint/suspicious/noExplicitAny: any Drizzle Postgres database.
	db: any;
	/** The app's `POST /api/v1/oauth/token`. */
	token: Route;
	/** The app's `POST /api/v1/oauth/revoke`. */
	revoke: Route;
	/** A protected GET of the app's that names the caller's account in its answer. */
	whoami: Route;
	/**
	 * The app's own route for signing a device out, when it has one, called with a bearer
	 * token. Without it the suite calls `cli.signOutDevice` for the other account.
	 */
	signOutDevice?: (accessToken: string, deviceId: string) => Response | Promise<Response>;
};

export type CliAuthSuiteOptions = {
	/** Called before each test: a database with the app's tables, and the app's wiring. */
	setup: () => Promise<CliAuthHarness>;
};

const VERIFIER = "v".repeat(43);
const REDIRECT = "http://127.0.0.1:5000/callback";
const URL_BASE = "http://localhost:3000/api/v1";

export function defineCliAuthSuite({ setup }: CliAuthSuiteOptions) {
	describe("command-line sign-in refuses what it should (typescript-template#172)", () => {
		let h: CliAuthHarness;
		let ada: string;
		let bob: string;
		let adaName: string;
		let bobName: string;

		beforeEach(async () => {
			h = await setup();
			const run = crypto.randomUUID().slice(0, 8);
			adaName = `ada-${run}`;
			bobName = `bob-${run}`;
			ada = await insertUser(h.db, `${adaName}@example.com`);
			bob = await insertUser(h.db, `${bobName}@example.com`);
			// Past the two-factor rule, so what is refused below is refused for its own reason.
			for (const id of [ada, bob]) {
				await h.db.update(user).set({ twoFactorEnabled: true }).where(eq(user.id, id));
			}
		});

		const post = (route: Route, path: string, body: unknown) =>
			route(
				new Request(`${URL_BASE}${path}`, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(body),
				}),
			);

		async function approve(userId: string) {
			const approver = { id: userId, twoFactorEnabled: true };
			const decision = await h.cli.decide(approver, {
				query: {
					response_type: "code",
					client_id: h.cli.clientId,
					redirect_uri: REDIRECT,
					code_challenge: pkceChallenge(VERIFIER),
					code_challenge_method: "S256",
					state: "state-1234",
					device: "Test device",
				},
				approve: true,
			});
			if (!("redirectTo" in decision)) throw new Error("approval gave no redirect");
			return new URL(decision.redirectTo).searchParams.get("code") ?? "";
		}

		const exchange = (code: string) =>
			post(h.token, "/oauth/token", {
				grant_type: "authorization_code",
				client_id: h.cli.clientId,
				code,
				code_verifier: VERIFIER,
				redirect_uri: REDIRECT,
			});

		const refresh = (refreshToken: string) =>
			post(h.token, "/oauth/token", {
				grant_type: "refresh_token",
				client_id: h.cli.clientId,
				refresh_token: refreshToken,
			});

		async function signIn(userId: string) {
			const response = await exchange(await approve(userId));
			expect(response.status).toBe(200);
			return (await response.json()) as { access_token: string; refresh_token: string };
		}

		async function whoami(headers: Record<string, string>) {
			const response = await h.whoami(new Request(`${URL_BASE}/me`, { headers }));
			return { status: response.status, body: await response.text() };
		}
		const bearer = (token: string) => whoami({ authorization: `Bearer ${token}` });

		async function deviceOf(userId: string) {
			const [device] = await h.cli.listDevices(userId);
			if (!device) throw new Error("no signed-in device");
			return device.id;
		}

		it("answers each token as its own account, never another's", async () => {
			const adas = await signIn(ada);
			const bobs = await signIn(bob);
			const asBob = await bearer(bobs.access_token);
			expect(asBob.status).toBe(200);
			expect(asBob.body).toContain(bobName);
			expect(asBob.body).not.toContain(adaName);
			const asAda = await bearer(adas.access_token);
			expect(asAda.status).toBe(200);
			expect(asAda.body).toContain(adaName);
			expect(asAda.body).not.toContain(bobName);
		});

		it("refuses another account's token on a signed-in device", async () => {
			const adas = await signIn(ada);
			const bobs = await signIn(bob);
			const device = await deviceOf(ada);
			if (h.signOutDevice) {
				const response = await h.signOutDevice(bobs.access_token, device);
				expect([403, 404]).toContain(response.status);
			} else {
				expect(await h.cli.signOutDevice(bob, device)).toBe(false);
			}
			expect((await h.cli.listDevices(bob)).map((d) => d.id)).not.toContain(device);
			expect((await bearer(adas.access_token)).status).toBe(200);
		});

		it("refuses an expired token", async () => {
			const pair = await signIn(ada);
			const past = new Date(Date.now() - 1000);
			await h.db
				.update(cliSession)
				.set({ accessExpiresAt: past, refreshExpiresAt: past })
				.where(eq(cliSession.userId, ada));
			expect((await bearer(pair.access_token)).status).toBe(401);
			expect((await refresh(pair.refresh_token)).status).toBe(400);
		});

		it("refuses a token after logout", async () => {
			const pair = await signIn(ada);
			const out = await post(h.revoke, "/oauth/revoke", { token: pair.refresh_token });
			expect(out.status).toBe(200);
			expect((await bearer(pair.access_token)).status).toBe(401);
			expect((await refresh(pair.refresh_token)).status).toBe(400);
		});

		it("refuses a device signed out from the list", async () => {
			const pair = await signIn(ada);
			expect(await h.cli.signOutDevice(ada, await deviceOf(ada))).toBe(true);
			expect((await bearer(pair.access_token)).status).toBe(401);
			expect((await refresh(pair.refresh_token)).status).toBe(400);
		});

		it("refuses the tokens a refresh replaced", async () => {
			const first = await signIn(ada);
			expect((await refresh(first.refresh_token)).status).toBe(200);
			expect((await bearer(first.access_token)).status).toBe(401);
			expect((await refresh(first.refresh_token)).status).toBe(400);
		});

		it("refuses a deleted account's token", async () => {
			const pair = await signIn(ada);
			await h.db.delete(user).where(eq(user.id, ada));
			expect((await bearer(pair.access_token)).status).toBe(401);
		});

		it("takes an access token from the Authorization header and nothing else", async () => {
			const pair = await signIn(ada);
			expect((await bearer(pair.refresh_token)).status).toBe(401);
			expect((await bearer(`clia_${"x".repeat(43)}`)).status).toBe(401);
			expect((await whoami({})).status).toBe(401);
			expect((await whoami({ cookie: `token=${pair.access_token}` })).status).toBe(401);
		});

		it("lets an approval code work once", async () => {
			const code = await approve(ada);
			expect((await exchange(code)).status).toBe(200);
			expect((await exchange(code)).status).toBe(400);
		});
	});
}

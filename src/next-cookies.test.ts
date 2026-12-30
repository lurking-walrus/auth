/** `better-auth/next-js` is loaded only by an instance that uses it (#6). */
import { beforeEach, describe, expect, it, vi } from "vitest";

const next = vi.hoisted(() => ({ loads: 0, cookies: [] as string[] }));
/** A new account, on a freshly loaded copy of the package. */
async function signUp(options: { nextCookies?: boolean }) {
	const { createAuth } = await import("./index");
	const { createTestDb } = await import("./test-fixtures/db");
	const auth = createAuth({
		db: await createTestDb(),
		secret: "test-secret-test-secret-test-secret-1234",
		baseURL: "http://localhost:3000",
		legalVersion: "2026-01-01",
		requireEmailVerification: false,
		sendEmail: async () => {},
		...options,
	});
	await auth.api.signUpEmail({
		body: {
			name: "Ada",
			email: "ada@example.com",
			password: "correct-horse-battery-staple",
			legalAcceptedVersion: "2026-01-01",
		} as never,
	});
}

beforeEach(() => {
	vi.resetModules();
	// Registered again each time, so the factory runs whenever the module is loaded anew. The
	// real plugin runs; its "after" hook is watched for the cookies it is handed.
	vi.doMock("better-auth/next-js", async (original) => {
		next.loads++;
		const real = await original<typeof import("better-auth/next-js")>();
		return {
			...real,
			nextCookies: () => {
				const plugin = real.nextCookies();
				const [hook] = plugin.hooks.after;
				const run = hook!.handler as unknown as (context: {
					context: { responseHeaders?: Headers };
				}) => Promise<unknown>;
				hook!.handler = (async (context: Parameters<typeof run>[0]) => {
					next.cookies.push(context.context.responseHeaders?.get("set-cookie") ?? "");
					return run(context);
				}) as never;
				return plugin;
			},
		};
	});
	next.loads = 0;
	next.cookies.length = 0;
});

describe("nextCookies", () => {
	it("is not loaded with nextCookies: false", async () => {
		await signUp({ nextCookies: false });
		expect(next.loads).toBe(0);
	});

	it("is loaded by default, and the real plugin gets a server call's session cookie", async () => {
		await signUp({});
		expect(next.loads).toBe(1);
		expect(next.cookies.join()).toContain("session_token=");
	});

	it("has the hooks better-auth's plugin has, so none is left behind", async () => {
		const mine = (await import("./next-cookies")).nextCookies();
		const theirs = (await import("better-auth/next-js")).nextCookies();
		expect(mine.id).toBe(theirs.id);
		expect(Object.keys(theirs).sort()).toEqual(["hooks", "id", "version"]);
		for (const when of ["before", "after"] as const) {
			expect(mine.hooks?.[when]).toHaveLength(theirs.hooks[when].length);
			for (const path of ["/get-session", "/sign-in/email"]) {
				const context = { path } as never;
				expect(mine.hooks?.[when]?.map((hook) => hook.matcher(context))).toEqual(
					theirs.hooks[when].map((hook) => hook.matcher(context)),
				);
			}
		}
	});
});

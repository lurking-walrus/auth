import { describe, expect, it, vi } from "vitest";
import type { AuthLike } from "./session";

const state = vi.hoisted(() => ({
	user: null as null | { id: string; role?: string; twoFactorEnabled?: boolean },
}));

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
	redirect: (url: string) => {
		throw new Error(`REDIRECT ${url}`);
	},
	notFound: () => {
		throw new Error("NOT_FOUND");
	},
}));

const POLICY = Symbol.for("@kornorg/auth/policy");

function fakeAuth(requireTwoFactor?: boolean) {
	const auth = {
		api: {
			getSession: async () =>
				state.user ? { user: state.user, session: { createdAt: new Date() } } : null,
		},
	} as unknown as AuthLike;
	if (requireTwoFactor !== undefined) {
		Object.defineProperty(auth, POLICY, { value: { requireTwoFactor, signupEnabled: false } });
	}
	return auth;
}

const { createAuthHelpers } = await import("./session");
const { createActionClients, SIGNED_OUT_MESSAGE } = await import("./safe-action");

describe("requireUser (ADR-0030)", () => {
	it("sends a stranger to sign-in, and an account without two-factor to set it up", async () => {
		const { requireUser } = createAuthHelpers({ auth: fakeAuth(true) });
		state.user = null;
		await expect(requireUser({ next: "/settings" })).rejects.toThrow(
			"REDIRECT /sign-in?next=%2Fsettings",
		);
		state.user = { id: "u1", twoFactorEnabled: false };
		await expect(requireUser({ next: "/settings" })).rejects.toThrow(
			"REDIRECT /two-factor/setup?next=%2Fsettings",
		);
		state.user = { id: "u1", twoFactorEnabled: true };
		await expect(requireUser()).resolves.toMatchObject({ id: "u1" });
	});

	it("reads whether two-factor is required from the instance createAuth built", async () => {
		state.user = { id: "u1", twoFactorEnabled: false };
		await expect(createAuthHelpers({ auth: fakeAuth(false) }).requireUser()).resolves.toMatchObject(
			{ id: "u1" },
		);
		// An instance createAuth didn't build is treated as requiring it.
		await expect(createAuthHelpers({ auth: fakeAuth() }).requireUser()).rejects.toThrow(
			"REDIRECT /two-factor/setup",
		);
	});

	it("takes the app's own paths", async () => {
		const { requireUser } = createAuthHelpers({
			auth: fakeAuth(true),
			signInPath: "/login",
			defaultNext: "/home",
			twoFactorSetupPath: "/security/2fa",
		});
		state.user = null;
		await expect(requireUser()).rejects.toThrow("REDIRECT /login?next=%2Fhome");
		state.user = { id: "u1" };
		await expect(requireUser()).rejects.toThrow("REDIRECT /security/2fa?next=%2Fhome");
	});
});

describe("the two-factor pages", () => {
	it("the setup page needs a session but not a second factor, and keeps next on-site", async () => {
		const { requireTwoFactorSetupUser } = createAuthHelpers({ auth: fakeAuth(true) });
		state.user = null;
		await expect(requireTwoFactorSetupUser({ next: "/billing" })).rejects.toThrow(
			`REDIRECT /sign-in?next=${encodeURIComponent("/two-factor/setup?next=%2Fbilling")}`,
		);
		state.user = { id: "u1", twoFactorEnabled: false };
		await expect(requireTwoFactorSetupUser({ next: "//evil.example" })).resolves.toEqual({
			user: state.user,
			next: "/dashboard",
			required: true,
		});
		state.user = { id: "u1", twoFactorEnabled: true };
		await expect(requireTwoFactorSetupUser({ next: "/billing" })).rejects.toThrow(
			"REDIRECT /billing",
		);
	});

	it("the code page sends someone already signed in on to next", async () => {
		const { redirectIfSignedIn } = createAuthHelpers({ auth: fakeAuth(true) });
		state.user = null;
		await expect(redirectIfSignedIn("/x")).resolves.toBe("/x");
		await expect(redirectIfSignedIn("https://evil.example")).resolves.toBe("/dashboard");
		state.user = { id: "u1", twoFactorEnabled: true };
		await expect(redirectIfSignedIn("/x")).rejects.toThrow("REDIRECT /x");
	});
});

describe("authActionClient", () => {
	it("refuses a signed-out caller and an account that still needs two-factor", async () => {
		const helpers = createAuthHelpers({ auth: fakeAuth(true) });
		const { authActionClient } = createActionClients(helpers);
		const action = authActionClient.action(async ({ ctx }) => ({
			id: (ctx.user as { id: string }).id,
		}));
		state.user = null;
		expect((await action()).serverError).toBeTruthy();
		state.user = { id: "u1", twoFactorEnabled: false };
		expect((await action()).serverError).toBeTruthy();
		state.user = { id: "u1", twoFactorEnabled: true };
		expect((await action()).data).toEqual({ id: "u1" });
		expect(SIGNED_OUT_MESSAGE).toContain("signed in");
	});
});

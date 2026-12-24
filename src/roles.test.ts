import { describe, expect, it, vi } from "vitest";
import type { AuthLike } from "./next/session";
import { hasRole, isRole, ROLES, roleOf } from "./roles";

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

/** A stand-in auth instance: only `api.getSession` is read. */
const auth = {
	api: {
		getSession: async () =>
			state.user ? { user: state.user, session: { createdAt: new Date() } } : null,
	},
} as unknown as AuthLike & {
	$Infer: { Session: { user: { id: string; role?: string }; session: object } };
};

async function helpers() {
	const { createAuthHelpers } = await import("./next/session");
	const { createActionClients } = await import("./next/safe-action");
	const session = createAuthHelpers({ auth, requireTwoFactor: false });
	return { ...session, ...createActionClients(session) };
}

describe("roles (ADR-0031)", () => {
	it("reads only a known role, and anything else grants nothing", () => {
		expect(roleOf({ role: "admin" })).toBe("admin");
		expect(roleOf({ role: "Admin" })).toBe("user");
		expect(roleOf({ role: "root" })).toBe("user");
		expect(roleOf({})).toBe("user");
		expect(roleOf(null)).toBe("user");
		expect(hasRole({ role: "admin" }, "admin")).toBe(true);
		expect(hasRole({ role: "user" }, "admin")).toBe(false);
		expect(hasRole(null, "user")).toBe(false);
		expect(isRole("admin")).toBe(true);
		expect(isRole(1)).toBe(false);
	});

	it("has exactly the two roles an operator script may set", () => {
		// The template's scripts/user-role.mts repeated this list; it can import ROLES now.
		expect([...ROLES]).toEqual(["user", "admin"]);
	});

	it("requireRole sends strangers to sign-in and answers everyone else without the role with a 404", async () => {
		const { requireRole } = await helpers();
		state.user = null;
		await expect(requireRole("admin", { next: "/admin" })).rejects.toThrow(
			"REDIRECT /sign-in?next=%2Fadmin",
		);
		state.user = { id: "u1", role: "user" };
		await expect(requireRole("admin")).rejects.toThrow("NOT_FOUND");
		state.user = { id: "u1", role: "admin" };
		await expect(requireRole("admin")).resolves.toMatchObject({ id: "u1" });
	});

	it("adminActionClient refuses an action to anyone but an admin", async () => {
		const { adminActionClient } = await helpers();
		const { z } = await import("zod/v4");
		const action = adminActionClient
			.schema(z.object({}))
			.action(async ({ ctx }) => ({ id: ctx.user.id }));
		state.user = { id: "u1", role: "user" };
		expect((await action({})).serverError).toBeTruthy();
		state.user = { id: "u1", role: "admin" };
		expect((await action({})).data).toEqual({ id: "u1" });
	});
});

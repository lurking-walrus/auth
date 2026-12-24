import { describe, expect, it, vi } from "vitest";
import type { AuthLike } from "./next/session";

vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

const state = vi.hoisted(() => ({ user: { id: "u1", twoFactorEnabled: false }, required: false }));
const auth = {
	api: { getSession: async () => ({ user: state.user }) },
} as unknown as AuthLike;

const { createAuthHelpers } = await import("./next/session");
const { withApiSession } = createAuthHelpers({ auth, requireTwoFactor: () => state.required });

describe("withApiSession", () => {
	it("marks a response with immutable headers as uncacheable", async () => {
		const route = withApiSession(() => Response.redirect("https://app.example.com/x", 302));
		const response = await route(new Request("https://app.example.com/api/x"));
		expect(response.status).toBe(302);
		expect(response.headers.get("location")).toBe("https://app.example.com/x");
		expect(response.headers.get("cache-control")).toBe("private, no-store");
	});

	it("refuses an account without two-factor while it is required (ADR-0030)", async () => {
		const route = withApiSession(() => Response.json({ ok: true }));
		state.required = true;
		const refused = await route(new Request("https://app.example.com/api/x"));
		expect(refused.status).toBe(403);
		expect(await refused.json()).toEqual({ error: "two_factor_required" });
		state.user = { id: "u1", twoFactorEnabled: true };
		expect((await route(new Request("https://app.example.com/api/x"))).status).toBe(200);
		state.required = false;
		state.user = { id: "u1", twoFactorEnabled: false };
		expect((await route(new Request("https://app.example.com/api/x"))).status).toBe(200);
	});

	it("answers 401 without a session", async () => {
		const signedOut = createAuthHelpers({
			auth: { api: { getSession: async () => null } } as unknown as AuthLike,
		});
		const route = signedOut.withApiSession(() => Response.json({ ok: true }));
		const response = await route(new Request("https://app.example.com/api/x"));
		expect(response.status).toBe(401);
		expect(response.headers.get("cache-control")).toBe("private, no-store");
	});
});

import type { BetterAuthPlugin } from "better-auth";
import { organization } from "better-auth/plugins/organization";
import { describe, expectTypeOf, it } from "vitest";
import { createAuth } from "./create-auth";
import type { TestDb } from "./testing/db";

const options = {
	db: {} as TestDb,
	secret: "test-secret-test-secret-test-secret-1234",
	baseURL: "http://localhost:3000",
	legalVersion: "2026-01-01",
	sendEmail: async () => {},
};

const fields = {
	id: "fields",
	schema: {
		user: { fields: { nickname: { type: "string", required: false } } },
		session: { fields: { device: { type: "string", required: false } } },
	},
} satisfies BetterAuthPlugin;

// Type-level: `pnpm typecheck` is what runs these. Never called, so nothing is built.
function withPlugins() {
	return {
		plain: createAuth({ ...options, plugins: [organization(), fields] }),
		mobile: createAuth({
			...options,
			plugins: [organization(), fields],
			mobile: { appScheme: "a" },
		}),
		noCookies: createAuth({ ...options, plugins: [organization(), fields], nextCookies: false }),
		both: createAuth({
			...options,
			plugins: [organization(), fields],
			mobile: { appScheme: "a" },
			nextCookies: true,
		}),
	};
}
function without() {
	return createAuth(options);
}
function turnedOff() {
	return createAuth({
		...options,
		twoFactor: false,
		accountDeletion: false,
		rateLimit: { enabled: false },
	});
}
function widened(plugins: BetterAuthPlugin[]) {
	return createAuth({ ...options, plugins });
}

type Built = ReturnType<typeof withPlugins>;
type SessionOf<A extends { $Infer: { Session: unknown } }> = A["$Infer"]["Session"];

describe("$Infer.Session", () => {
	it("has the fields an app's plugins add, with and without mobile and nextCookies", () => {
		type All = SessionOf<Built[keyof Built]>;
		expectTypeOf<SessionOf<Built["plain"]>["session"]>().toHaveProperty("activeOrganizationId");
		expectTypeOf<SessionOf<Built["mobile"]>["session"]>().toHaveProperty("activeOrganizationId");
		expectTypeOf<SessionOf<Built["noCookies"]>["session"]>().toHaveProperty("device");
		expectTypeOf<SessionOf<Built["both"]>["user"]>().toHaveProperty("nickname");
		expectTypeOf<All["session"]["activeOrganizationId"]>().toEqualTypeOf<
			string | null | undefined
		>();
		expectTypeOf<All["user"]["nickname"]>().toEqualTypeOf<string | null | undefined>();
		expectTypeOf<Built["mobile"]["api"]>().toHaveProperty("createOrganization");
	});

	it("keeps the package's own fields, with no plugins and with a widened list", () => {
		type Plain = SessionOf<ReturnType<typeof without>>;
		type Widened = SessionOf<ReturnType<typeof widened>>;
		expectTypeOf<Plain["user"]["role"]>().not.toBeAny();
		expectTypeOf<Plain["user"]>().toHaveProperty("legalAcceptedVersion");
		expectTypeOf<Plain["user"]>().toEqualTypeOf<Widened["user"]>();
		expectTypeOf<Plain["session"]>().toEqualTypeOf<Widened["session"]>();
		expectTypeOf<Plain["session"]>().not.toHaveProperty("activeOrganizationId");
	});

	it("has twoFactorEnabled, from the package's own two-factor plugin", () => {
		type All = SessionOf<Built[keyof Built]>;
		type Plain = SessionOf<ReturnType<typeof without>>;
		type Widened = SessionOf<ReturnType<typeof widened>>;
		type Enabled = boolean | null | undefined;
		expectTypeOf<Plain["user"]["twoFactorEnabled"]>().toEqualTypeOf<Enabled>();
		expectTypeOf<All["user"]["twoFactorEnabled"]>().toEqualTypeOf<Enabled>();
		expectTypeOf<Widened["user"]["twoFactorEnabled"]>().toEqualTypeOf<Enabled>();
	});

	it("is the same with two-factor, account deletion and rate limits turned off", () => {
		type Off = SessionOf<ReturnType<typeof turnedOff>>;
		type Plain = SessionOf<ReturnType<typeof without>>;
		expectTypeOf<Off["user"]>().toEqualTypeOf<Plain["user"]>();
		expectTypeOf<Off["session"]>().toEqualTypeOf<Plain["session"]>();
	});
});

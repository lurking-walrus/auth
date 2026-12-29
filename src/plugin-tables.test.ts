import { organization } from "better-auth/plugins/organization";
import { pgTable, text } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { createAuth } from "./create-auth";
import * as schema from "./test-fixtures/organization-schema";
import { createTestDb as createKitTestDb, type TestDb } from "./testing/db";
import { authPost, CookieJar } from "./testing/http";

const BASE = "http://localhost:3000";
const LEGAL = "2026-01-01";
const PASSWORD = "correct horse battery staple 9";
const options = {
	secret: "test-secret-test-secret-test-secret-1234",
	baseURL: BASE,
	legalVersion: LEGAL,
	signupEnabled: true,
	requireTwoFactor: false,
	requireEmailVerification: false,
	nextCookies: false,
	sendEmail: async () => {},
};

describe("a plugin with its own tables", () => {
	it("runs the organization plugin end to end against the app's tables", async () => {
		const db = await createKitTestDb({ schema });
		const { session, organization: organizationTable, member, invitation } = schema;
		const auth = createAuth({
			...options,
			db,
			plugins: [organization()],
			schema: { session, organization: organizationTable, member, invitation },
		});

		async function signUp(email: string) {
			const jar = new CookieJar();
			const body = { email, password: PASSWORD, name: email, legalAcceptedVersion: LEGAL };
			const response = await authPost(auth, "/sign-up/email", body, { baseURL: BASE, jar });
			expect(response.status).toBe(200);
			return jar;
		}
		async function post(path: string, body: Record<string, unknown>, jar: CookieJar) {
			const response = await authPost(auth, path, body, { baseURL: BASE, jar });
			const text = await response.text();
			expect(response.status, text).toBe(200);
			return JSON.parse(text);
		}

		const owner = await signUp("owner@example.com");
		const guest = await signUp("guest@example.com");
		const created = await post("/organization/create", { name: "Acme", slug: "acme" }, owner);
		const invited = await post(
			"/organization/invite-member",
			{ organizationId: created.id, email: "guest@example.com", role: "member" },
			owner,
		);
		await post("/organization/accept-invitation", { invitationId: invited.id }, guest);
		await post("/organization/set-active", { organizationId: created.id }, guest);

		expect(await db.select().from(organizationTable)).toMatchObject([{ slug: "acme" }]);
		expect((await db.select().from(member)).map((m) => m.role).sort()).toEqual(["member", "owner"]);
		expect(await db.select().from(invitation)).toMatchObject([{ status: "accepted" }]);
		const active = (await db.select().from(session)).map((s) => s.activeOrganizationId);
		expect(active).toContain(created.id);
	});

	it("refuses a plugin model that would use one of the package's tables", () => {
		const db = {} as TestDb;
		const renamed = organization({ schema: { member: { modelName: "account" } } });
		expect(() => createAuth({ ...options, db, plugins: [renamed] })).toThrow(
			"built-in `account` table",
		);
		const invite = { id: "invites", schema: { signupInvite: { fields: {} } } };
		expect(() => createAuth({ ...options, db, plugins: [invite] })).toThrow(
			"built-in `signupInvite` table",
		);
		const moved = { id: "codes", schema: { twoFactor: { modelName: "codes", fields: {} } } };
		expect(() => createAuth({ ...options, db, plugins: [moved] })).toThrow("can't be renamed");
		const sameName = pgTable("user", { id: text("id").primaryKey() });
		expect(() =>
			createAuth({ ...options, db, plugins: [organization()], schema: { member: sameName } }),
		).toThrow("same table name as the built-in `user` table");
		expect(() =>
			createAuth({ ...options, db, plugins: [organization()], schema: { member: schema.session } }),
		).toThrow("built-in `session` table");
	});

	it("leaves a schema passed whole, and a plugin that adds a column, as they were", () => {
		const db = {} as TestDb;
		const adds = {
			id: "nickname",
			schema: { user: { fields: { nickname: { type: "string" as const, required: false } } } },
		};
		expect(() => createAuth({ ...options, db, schema, plugins: [adds] })).not.toThrow();
	});
});

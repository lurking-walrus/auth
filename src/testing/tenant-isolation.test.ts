import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { allTables } from "../account-purge";
import * as schema from "../test-fixtures/app-schema";
import { createTestDb, insertUser, type TestDb } from "../test-fixtures/db";
import { runtime } from "../test-fixtures/runtime";
import {
	callAction,
	callRoute,
	defineTenantIsolationSuite,
	discoverActions,
	discoverRoutes,
	type IsolationAccount,
	type IsolationHarness,
	type IsolationSpec,
	leaks,
	rowsNaming,
} from "./tenant-isolation";

/** The kit run against a small fixture app (src/test-fixtures/app, .../lib), as an app runs it. */
const FIXTURES = join(import.meta.dirname, "..", "test-fixtures");
const routes = discoverRoutes(join(FIXTURES, "app"));
const actions = discoverActions(join(FIXTURES, "lib"), FIXTURES);
const BASE = "http://localhost:3000";

type Harness = IsolationHarness & { db: TestDb };

async function account(db: TestDb, email: string): Promise<IsolationAccount> {
	const id = await insertUser(db, email);
	const [row] = await db
		.insert(schema.note)
		.values({ userId: id, title: `Private note of ${email}` })
		.returning({ id: schema.note.id });
	return { id, email, extra: { noteId: row?.id ?? "" } };
}

const routeSpecs: Record<string, IsolationSpec<Harness>> = {
	"GET /api/health": { public: "A health check that reads nothing about anyone." },
	"GET /api/hello": { public: "A greeting that is the same for everyone who asks." },
	"POST /api/hello": { public: "A greeting that is the same for everyone who asks." },
	// Handing back the unread Response works: the kit reads its body.
	"GET /api/notes": {
		check: async () => {
			const response = await callRoute(routes, "GET /api/notes", {}, { baseURL: BASE });
			expect(response.status).toBe(200);
			return response;
		},
	},
	"DELETE /api/notes/[id]": {
		check: async (h) => {
			const response = await callRoute(
				routes,
				"DELETE /api/notes/[id]",
				{ params: { id: h.victim.extra.noteId ?? "" } },
				{ baseURL: BASE },
			);
			expect(response.status).toBe(404);
			return response.text();
		},
	},
};

const actionSpecs: Record<string, IsolationSpec<Harness>> = {
	"lib/actions.ts#renameNote": {
		check: async (h) => {
			const result = await callAction(actions, "lib/actions.ts#renameNote", {
				id: h.victim.extra.noteId,
				title: "pwned",
			});
			expect(result.serverError).toBe("Note not found");
		},
		noOutput: "This fixture drops the answer to show a spec may say why.",
	},
};

defineTenantIsolationSuite<Harness>({
	routes,
	actions,
	routeSpecs,
	actionSpecs,
	tables: allTables(schema),
	expectRoutes: ["GET /api/notes", "DELETE /api/notes/[id]", "GET /api/hello"],
	expectActions: ["lib/actions.ts#renameNote"],
	setup: async () => {
		const db = await createTestDb();
		runtime.db = db;
		const victim = await account(db, "victim@example.com");
		const attacker = await account(db, "attacker@example.com");
		runtime.signedIn = { id: attacker.id, email: attacker.email };
		return { db, victim, attacker };
	},
});

describe("the isolation checks would catch a leak", () => {
	it("rowsNaming sees a changed row, and leaks finds an id in an answer", async () => {
		const db = await createTestDb();
		const victim = await account(db, "v@example.com");
		const before = await rowsNaming(db, allTables(schema), victim);
		await db.update(schema.note).set({ title: "changed" });
		expect(await rowsNaming(db, allTables(schema), victim)).not.toEqual(before);
		expect(leaks({ notes: [{ id: victim.extra.noteId }] }, victim)).toEqual([victim.extra.noteId]);
		expect(leaks("nothing here", victim)).toEqual([]);
	});

	it("discovery drops route groups and reads destructured exports", () => {
		expect([...routes.keys()].sort()).toEqual([
			"DELETE /api/notes/[id]",
			"GET /api/health",
			"GET /api/hello",
			"GET /api/notes",
			"POST /api/hello",
		]);
		expect([...actions.keys()]).toEqual(["lib/actions.ts#renameNote"]);
	});
});

/** Isolation specs that compare nothing. */

import { allTables } from "../../account-purge";
import { defineTenantIsolationSuite, type IsolationHarness } from "../../testing/tenant-isolation";
import * as schema from "../app-schema";
import { createTestDb, insertUser } from "../db";

const account = (id: string, email: string) => ({ id, email, extra: {} });

defineTenantIsolationSuite<IsolationHarness>({
	routes: new Map([
		["GET /api/silent", "unused"],
		["GET /api/consumed", "unused"],
	]),
	actions: new Map(),
	routeSpecs: {
		"GET /api/silent": { check: async () => {} },
		"GET /api/consumed": {
			check: async () => {
				const response = new Response("anything");
				await response.text();
				return response;
			},
		},
	},
	actionSpecs: {},
	tables: allTables(schema),
	setup: async () => {
		const db = await createTestDb();
		const victim = account(await insertUser(db, "v@example.com"), "v@example.com");
		return { db, victim, attacker: account("attacker", "a@example.com") };
	},
});

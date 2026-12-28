/** Apps whose purge lists say more than their deletion does. */
import { describe } from "vitest";
import { defineAccountPurgeSuite } from "../../testing/account-purge";
import * as schema from "../app-schema";
import { APP_EXPLICITLY_PURGED } from "../app-schema";
import { createTestDb } from "../db";

const lists = { schema, explicitlyPurged: APP_EXPLICITLY_PURGED };

describe("listed-but-never-deleted", () =>
	defineAccountPurgeSuite({
		...lists,
		deletion: {
			createDb: createTestDb,
			seed: async (db, account) => {
				await db.insert(schema.contactMessage).values({ email: account.email, message: "Help" });
			},
			deleteAccountData: async () => {},
		},
	}));

describe("nothing-seeded", () =>
	defineAccountPurgeSuite({ ...lists, deletion: { createDb: createTestDb } }));

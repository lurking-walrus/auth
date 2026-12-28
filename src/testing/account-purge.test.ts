import { eq } from "drizzle-orm";
import * as schema from "../test-fixtures/app-schema";
import { APP_EXPLICITLY_PURGED } from "../test-fixtures/app-schema";
import { createTestDb } from "../test-fixtures/db";
import { defineAccountPurgeSuite } from "./account-purge";

/** The coverage suite as an app registers it, over the fixture app's schema. */
defineAccountPurgeSuite({
	schema,
	explicitlyPurged: APP_EXPLICITLY_PURGED,
	deletion: {
		createDb: createTestDb,
		seed: async (db, account) => {
			await db.insert(schema.contactMessage).values({ email: account.email, message: "Help" });
			await db.insert(schema.note).values({ userId: account.id, title: "Mine" });
		},
		deleteAccountData: async (account, db) => {
			await db.delete(schema.contactMessage).where(eq(schema.contactMessage.email, account.email));
		},
	},
});

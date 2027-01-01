/**
 * The account-deletion coverage check for an app's own schema (ADR-0031): a table added later
 * can't quietly survive a deletion. It fails until each table cascades from `user`, is named
 * in the app's explicitly-purged list (deleted in `createAuth({ deleteAccountData })`), or is
 * named as holding no one person's data.
 *
 * The lists alone can't show that the app deletes what it names. Pass `deletion` to delete a
 * seeded account for real and look:
 *
 *   deletion: {
 *     createDb: () => createTestDb({ schema, migrationsFolder: "drizzle" }),
 *     seed: async (db, account) => { ...a row for the account in each table you purge... },
 *     deleteAccountData: (account, db) => deleteAccountData(account), // what createAuth() gets
 *   },
 */
import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import type { DeletedAccount } from "../account-deletion";
import {
	AUTH_EXPLICITLY_PURGED,
	AUTH_NOT_USER_DATA,
	allTables,
	cascadesFromUser,
	directUserColumn,
	type PurgeTables,
	purgeAuthRows,
	tableName,
} from "../account-purge";
import * as authSchema from "../schema";
import { insertUser } from "./db";
import { rowsNaming } from "./tenant-isolation";

export type AccountPurgeLists = {
	/** The app's whole schema module (`import * as schema from "@/db/schema"`). */
	schema: Record<string, unknown>;
	/** The app's tables holding a person's id or email without a foreign key, and why. */
	explicitlyPurged?: Record<string, string>;
	/** The app's tables that hold no one person's data, and why. */
	notUserData?: Record<string, string>;
};

export type AccountPurgeDeletion = {
	/** A throwaway database with the app's tables: `createTestDb({ schema, ... })`. */
	// biome-ignore lint/suspicious/noExplicitAny: any Drizzle Postgres database.
	createDb: () => Promise<any>;
	/**
	 * Adds the account's rows to every table in `explicitlyPurged`, and any other worth
	 * checking; the kit adds the user row and the auth tables' own. Return `marks` for other
	 * values that name the account (a billing customer id, say).
	 */
	seed?: (
		// biome-ignore lint/suspicious/noExplicitAny: whatever createDb returned.
		db: any,
		account: DeletedAccount,
	) => Promise<void> | Promise<{ marks?: string[] }>;
	/**
	 * What the app passes to `createAuth({ deleteAccountData })`, or with `accountDeletion: false`
	 * what its own flow runs before `purgeAuthRows()`.
	 */
	// biome-ignore lint/suspicious/noExplicitAny: whatever createDb returned.
	deleteAccountData?: (account: DeletedAccount, db: any) => Promise<void>;
};

/** What the coverage check finds wrong, each list empty when all is well. */
export function accountPurgeCoverage(lists: AccountPurgeLists) {
	const purged = { ...AUTH_EXPLICITLY_PURGED, ...lists.explicitlyPurged };
	const neutral = { ...AUTH_NOT_USER_DATA, ...lists.notUserData };
	const tables = allTables(lists.schema);
	return {
		unaccounted: tables
			.filter((t) => !(cascadesFromUser(t) || tableName(t) in purged || tableName(t) in neutral))
			.map(tableName),
		notCascade: tables
			.filter((t) => {
				const fk = directUserColumn(t);
				return fk && fk.onDelete !== "cascade";
			})
			.map(tableName),
		looseUserIdNotPurged: tables
			.filter((t) => !directUserColumn(t))
			.filter((t) => getTableConfig(t).columns.some((c) => /(^|_)user_id$/.test(c.name)))
			.map(tableName)
			.filter((name) => !(name in purged)),
		namedTwice: Object.keys(purged).filter((name) => name in neutral),
		namedButMissing: [...Object.keys(purged), ...Object.keys(neutral)].filter(
			(name) => !tables.some((t) => tableName(t) === name),
		),
	};
}

/**
 * Seeds an account, deletes it as `createAuth()` does (the app's cleanup, then the auth
 * rows), and reports which purged tables the seed missed and which tables still name it.
 */
async function deleteSeededAccount(lists: AccountPurgeLists, deletion: AccountPurgeDeletion) {
	const tables = allTables(lists.schema);
	const own = { ...authSchema, ...lists.schema } as unknown as PurgeTables;
	const db = await deletion.createDb();
	const email = "purged@example.com";
	const account = { id: await insertUser(db, email, own.user), email, emailVerified: false };
	await db.insert(own.verification).values({
		id: crypto.randomUUID(),
		identifier: email,
		value: account.id,
		expiresAt: new Date(Date.now() + 3_600_000),
	});
	await db.insert(own.signupInvite).values({
		codeHash: crypto.randomUUID(),
		email,
		usedEmail: email,
		expiresAt: new Date(Date.now() + 3_600_000),
	});
	const seeded = await deletion.seed?.(db, account);
	const who = { ...account, marks: seeded?.marks, extra: {} };
	const before = await rowsNaming(db, tables, who);
	const purged = { ...AUTH_EXPLICITLY_PURGED, ...lists.explicitlyPurged };
	const unseeded = Object.keys(purged).filter((name) => before[name]?.length === 0);
	await deletion.deleteAccountData?.(account, db);
	await purgeAuthRows(db, account, own);
	const after = await rowsNaming(db, tables, who);
	const remaining = Object.keys(after).filter((name) => after[name]?.length);
	return { unseeded, remaining };
}

/** Registers the coverage checks, and with `deletion` a real deletion, in the app's suite. */
export function defineAccountPurgeSuite(
	lists: AccountPurgeLists & { deletion?: AccountPurgeDeletion },
): void {
	describe("every table is accounted for when an account is deleted (ADR-0031)", () => {
		const found = accountPurgeCoverage(lists);
		it("each table cascades from user, is purged explicitly, or holds no one's data", () => {
			expect(
				found.unaccounted,
				"a table that neither cascades from user nor is named in the purge lists would survive an account deletion",
			).toEqual([]);
		});
		it("every foreign key to user is ON DELETE CASCADE (anything else blocks or orphans a deletion)", () => {
			expect(found.notCascade).toEqual([]);
		});
		it("a user_id column with no foreign key is purged explicitly", () => {
			expect(found.looseUserIdNotPurged).toEqual([]);
		});
		it("no table is named twice, and every named table exists", () => {
			expect(found.namedTwice).toEqual([]);
			expect(found.namedButMissing).toEqual([]);
		});
		const { deletion } = lists;
		if (deletion) {
			it("deleting a seeded account leaves no row that names it", async () => {
				const { unseeded, remaining } = await deleteSeededAccount(lists, deletion);
				expect(unseeded, "`seed` added no row for the account to these purged tables").toEqual([]);
				expect(remaining, "these tables still name the deleted account").toEqual([]);
			}, 60_000);
		}
	});
}

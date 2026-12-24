/**
 * The account-deletion coverage check for an app's own schema (ADR-0031): a table added later
 * can't quietly survive a deletion. It fails until each table cascades from `user`, is named
 * in the app's explicitly-purged list (deleted in `createAuth({ deleteAccountData })`), or is
 * named as holding no one person's data.
 */
import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import {
	AUTH_EXPLICITLY_PURGED,
	AUTH_NOT_USER_DATA,
	allTables,
	cascadesFromUser,
	directUserColumn,
	tableName,
} from "../account-purge";

export type AccountPurgeLists = {
	/** The app's whole schema module (`import * as schema from "@/db/schema"`). */
	schema: Record<string, unknown>;
	/** The app's tables holding a person's id or email without a foreign key, and why. */
	explicitlyPurged?: Record<string, string>;
	/** The app's tables that hold no one person's data, and why. */
	notUserData?: Record<string, string>;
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

/** Registers the coverage checks in the app's suite. */
export function defineAccountPurgeSuite(lists: AccountPurgeLists): void {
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
	});
}

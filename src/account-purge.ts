/**
 * What deleting an account removes (ADR-0031). Every function takes the database it runs
 * against, and the schema helpers take the app's whole schema module, so the app's tests
 * (`defineAccountPurgeSuite` in `@kornorg/auth/testing`) check its own tables.
 *
 * The deletion itself is one row, `DELETE FROM "user"`: every table keyed by a user declares
 * `ON DELETE CASCADE` to `user.id`, directly or through a parent that does. A few tables
 * hold a person's id or email with no foreign key, so the cascade can't reach them; each is
 * named in an explicitly-purged list with why, and deleted first. The auth tables' own are in
 * AUTH_EXPLICITLY_PURGED; an app adds its own (support messages, say) and deletes them in
 * `createAuth({ deleteAccountData })`, which runs before `purgeAuthRows()`.
 *
 * No transaction: Neon's HTTP driver has no interactive ones. `purgeAuthRows` is therefore not
 * atomic: each statement commits by itself. The loose rows go first and the user row last, so a
 * failure part-way leaves the account in place and has only removed rows that were going
 * anyway, and running it again finishes the job.
 */
import { eq, inArray, is, or, sql } from "drizzle-orm";
import { getTableConfig, type PgColumn, PgTable } from "drizzle-orm/pg-core";
import type { AuthDatabase } from "./database";
import * as authSchema from "./schema";

/** The auth tables holding a person's id or email WITHOUT a foreign key; `purgeAuthRows` deletes them. */
export const AUTH_EXPLICITLY_PURGED: Record<string, string> = {
	verification:
		"better-auth's one-time values: a password-reset token or a two-factor challenge stores the user id as its value, an email change stores the address as its identifier, and the state of an account being linked to a provider holds the user id inside JSON.",
	signup_invite:
		"Sign-up invitations exist before the account does, so they carry no user id, only the invitee's email (the bound address and the address that used it). Rows naming the account's email go.",
};

/** Auth tables that hold no one person's data. Named so adding one is a decision, not an accident. */
export const AUTH_NOT_USER_DATA: Record<string, string> = {
	user: "The row itself; deleting it is the deletion.",
	rate_limit:
		"better-auth's rate-limit counters, keyed by client address and path; each window ends within minutes.",
};

type AnyTable = PgTable;

/** Every Drizzle table in a schema module (`import * as schema from "./schema"`). */
export function allTables(schema: Record<string, unknown> = authSchema): AnyTable[] {
	return (Object.values(schema) as unknown[]).filter((v): v is AnyTable => is(v, PgTable));
}

export function tableName(table: AnyTable): string {
	return getTableConfig(table).name;
}

/** The column that points straight at `user.id`, when there is one. */
export function directUserColumn(table: AnyTable): { column: PgColumn; onDelete?: string } | null {
	for (const fk of getTableConfig(table).foreignKeys) {
		const ref = fk.reference();
		if (getTableConfig(ref.foreignTable).name === "user" && ref.columns[0]) {
			return { column: ref.columns[0], onDelete: fk.onDelete };
		}
	}
	return null;
}

/** Does deleting the user row reach this table through ON DELETE CASCADE alone? */
export function cascadesFromUser(table: AnyTable, seen = new Set<string>()): boolean {
	const name = tableName(table);
	if (seen.has(name)) return false;
	seen.add(name);
	for (const fk of getTableConfig(table).foreignKeys) {
		if (fk.onDelete !== "cascade") continue;
		const parent = fk.reference().foreignTable;
		if (tableName(parent) === "user" || cascadesFromUser(parent, seen)) return true;
	}
	return false;
}

type Database = Pick<AuthDatabase, "delete" | "select">;

/** The tables `purgeAuthRows` deletes from; an app's own copies, when it defines them. */
export type PurgeTables = {
	user: typeof authSchema.user;
	verification: typeof authSchema.verification;
	signupInvite: typeof authSchema.signupInvite;
};

/** Whether a `verification` value is the OAuth state of linking a provider to this account. */
function isLinkStateOf(value: string, userId: string): boolean {
	try {
		const parsed = JSON.parse(value) as { link?: { userId?: unknown } } | null;
		return parsed?.link?.userId === userId;
	} catch {
		return false;
	}
}

/**
 * Removes the auth rows of one account: its `verification` rows (reset tokens, two-factor
 * challenges, email changes, provider-link states), the invitations naming its address, and the
 * user row last, with every table that cascades from it.
 *
 * `createAuth()` runs it for you, after `deleteAccountData`. Call it from an app's own deletion
 * flow (`accountDeletion: false`), after deleting the app's rows that have no foreign key to
 * `user.id`. It only deletes: the flow must have re-authenticated the person first, and then
 * clears their session cookie.
 *
 * Not atomic: the statements commit one by one, because Neon's HTTP driver has no interactive
 * transactions. A failure leaves the user row in place; run it again. On a driver that has
 * them, pass a transaction as `database` to make it all or nothing.
 *
 * `account` must be the signed-in person's own `id` and `email`, from the session.
 */
export async function purgeAuthRows(
	database: Database,
	account: { id: string; email: string },
	tables: PurgeTables = authSchema,
): Promise<void> {
	const email = account.email.toLowerCase();
	await database
		.delete(tables.verification)
		.where(
			or(
				eq(tables.verification.value, account.id),
				eq(tables.verification.identifier, account.email),
			),
		);
	// strpos only narrows: a row goes when its parsed `link.userId` is this id exactly.
	const mentioning = await database
		.select({ id: tables.verification.id, value: tables.verification.value })
		.from(tables.verification)
		.where(sql`strpos(${tables.verification.value}, ${account.id}) > 0`);
	const linkStates = mentioning
		.filter((row) => isLinkStateOf(row.value, account.id))
		.map((row) => row.id);
	if (linkStates.length > 0) {
		await database.delete(tables.verification).where(inArray(tables.verification.id, linkStates));
	}
	await database
		.delete(tables.signupInvite)
		.where(or(eq(tables.signupInvite.usedEmail, email), eq(tables.signupInvite.email, email)));
	// Every user-keyed table cascades from this row (asserted by the app's purge suite).
	await database.delete(tables.user).where(eq(tables.user.id, account.id));
}

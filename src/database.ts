/**
 * The database the package runs against: any Drizzle Postgres database (node-postgres, Neon
 * HTTP, PGlite, postgres.js). Only the query builder is used, never a driver-specific call.
 *
 * Passed either as the database itself or as a function returning it, so an app whose
 * database module opens its connection lazily can hand over the getter.
 */
import type { PgDatabase } from "drizzle-orm/pg-core";

// biome-ignore lint/suspicious/noExplicitAny: every Drizzle Postgres driver, whatever its result type and schema.
export type AuthDatabase = PgDatabase<any, any, any>;

export type DatabaseSource = AuthDatabase | (() => AuthDatabase);

export function resolveDatabase(source: DatabaseSource): AuthDatabase {
	return typeof source === "function" ? source() : source;
}

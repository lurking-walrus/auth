/**
 * A throwaway in-memory Postgres (PGlite) for tests that need real SQL: conditional updates,
 * unique constraints, cascades. No server or DATABASE_URL needed, so it runs in CI.
 *
 * Point it at the app's own migrations, so the tests run the schema production runs:
 *
 *   const db = await createTestDb({ schema, migrationsFolder: "drizzle" });
 *
 * Without `migrationsFolder` the tables are created straight from the schema (drizzle-kit's
 * generator), which is what this package's own tests do.
 *
 * Needs `@electric-sql/pglite` (and `drizzle-kit` without migrations) in the app's
 * devDependencies.
 */
import type { PgDatabase } from "drizzle-orm/pg-core";
import * as authSchema from "../schema";

// biome-ignore lint/suspicious/noExplicitAny: the query-result type of whichever driver.
export type TestDb<S extends Record<string, unknown> = typeof authSchema> = PgDatabase<any, S>;

export async function createTestDb<S extends Record<string, unknown> = typeof authSchema>(
	options: { schema?: S; migrationsFolder?: string } = {},
): Promise<TestDb<S>> {
	const schema = (options.schema ?? authSchema) as S;
	const { PGlite } = await import("@electric-sql/pglite");
	const { drizzle } = await import("drizzle-orm/pglite");
	const client = new PGlite();
	const db = drizzle({ client, schema });
	if (options.migrationsFolder) {
		const { migrate } = await import("drizzle-orm/pglite/migrator");
		await migrate(db, { migrationsFolder: options.migrationsFolder });
	} else {
		const kit = await import("drizzle-kit/api");
		const statements = await kit.generateMigration(
			kit.generateDrizzleJson({}),
			kit.generateDrizzleJson(schema),
		);
		for (const statement of statements) await client.exec(statement);
	}
	return db as unknown as TestDb<S>;
}

/** Inserts a user row and returns its id. */
export async function insertUser(
	// biome-ignore lint/suspicious/noExplicitAny: any Drizzle Postgres database.
	db: PgDatabase<any, any>,
	email: string,
	table: typeof authSchema.user = authSchema.user,
): Promise<string> {
	const id = crypto.randomUUID();
	await db.insert(table).values({ id, name: email.split("@")[0] ?? "user", email });
	return id;
}

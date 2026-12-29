/**
 * An app's plugin may bring tables of its own (organizations, say): `createAuth()` hands the
 * app's `schema` to the database adapter, which finds each table by the plugin's model name.
 * A model that would land in one of this package's tables is refused here, because better-auth
 * would otherwise read and write that table as if it were the plugin's.
 */
import type { BetterAuthPlugin } from "better-auth";
import { is } from "drizzle-orm";
import { getTableConfig, PgTable } from "drizzle-orm/pg-core";

/** better-auth merges a plugin's fields for these into the table: that is how one adds a column. */
const EXTENSIBLE = ["user", "session", "account", "verification", "rateLimit", "twoFactor"];
const BUILT_IN = [...EXTENSIBLE, "signupInvite"];
/** For these better-auth takes the name from its options and ignores a plugin's `modelName`. */
const NAME_IGNORED = ["user", "session", "account", "verification", "rateLimit"];

function sqlName(table: unknown): string | null {
	if (!is(table, PgTable)) return null;
	const { schema, name } = getTableConfig(table);
	return `${schema ?? "public"}.${name}`;
}

/** Why a plugin's table collides with one of the package's, or null. */
export function pluginTableRefusal(
	plugins: BetterAuthPlugin[],
	tables: Record<string, unknown>,
): string | null {
	for (const plugin of plugins) {
		for (const [key, model] of Object.entries(plugin.schema ?? {})) {
			if (NAME_IGNORED.includes(key)) continue;
			const modelName = model.modelName || key;
			const what = `plugin "${plugin.id}" model \`${key}\``;
			if (EXTENSIBLE.includes(key)) {
				if (modelName !== key) return `${what} can't be renamed to \`${modelName}\``;
				continue;
			}
			if (BUILT_IN.includes(modelName)) {
				return `${what} would be stored in the built-in \`${modelName}\` table; give it another \`modelName\``;
			}
			const name = sqlName(tables[modelName]);
			const taken = name && BUILT_IN.find((builtIn) => sqlName(tables[builtIn]) === name);
			if (taken) {
				return `${what}: \`schema.${modelName}\` has the same table name as the built-in \`${taken}\` table`;
			}
		}
	}
	return null;
}

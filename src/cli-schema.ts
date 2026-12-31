/**
 * The tables behind command-line sign-in, for an app that has a CLI to re-export from its
 * own Drizzle schema, next to `@kornorg/auth/schema`:
 *
 *   export * from "@kornorg/auth/cli/schema";
 *
 * Names, columns and indexes are the template's, so an app that already ran the template's
 * migrations has nothing to migrate. Only SHA-256 hashes of codes and tokens are stored, and
 * both tables go with the account.
 */
import { index, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { user } from "./schema";

export const cliAuthCode = pgTable(
	"cli_auth_code",
	{
		codeHash: text("code_hash").primaryKey(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		// PKCE S256 challenge and the exact redirect URI the code was issued for.
		codeChallenge: text("code_challenge").notNull(),
		redirectUri: text("redirect_uri").notNull(),
		deviceName: text("device_name").notNull(),
		expiresAt: timestamp("expires_at").notNull(),
		// Set when the code is exchanged; a code works once.
		usedAt: timestamp("used_at"),
		createdAt: timestamp("created_at")
			.$defaultFn(() => new Date())
			.notNull(),
	},
	(table) => [index("cli_auth_code_user_id_idx").on(table.userId)],
);

export const cliSession = pgTable(
	"cli_session",
	{
		id: text("id")
			.primaryKey()
			.$defaultFn(() => crypto.randomUUID()),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		deviceName: text("device_name").notNull(),
		accessTokenHash: text("access_token_hash").notNull().unique(),
		accessExpiresAt: timestamp("access_expires_at").notNull(),
		// Rotated on every refresh; the expiry moves forward each time, so a device stays
		// signed in until it goes unused for the refresh lifetime.
		refreshTokenHash: text("refresh_token_hash").notNull().unique(),
		refreshExpiresAt: timestamp("refresh_expires_at").notNull(),
		lastUsedAt: timestamp("last_used_at"),
		revokedAt: timestamp("revoked_at"),
		createdAt: timestamp("created_at")
			.$defaultFn(() => new Date())
			.notNull(),
	},
	(table) => [index("cli_session_user_id_idx").on(table.userId)],
);

/**
 * The auth tables, for the app to re-export from its own Drizzle schema:
 *
 *   // src/db/schema.ts
 *   export * from "@kornorg/auth/schema";
 *
 * The app's `drizzle-kit generate` then writes the migrations, so every app keeps its own
 * users and sessions in its own database (typescript-template#167). Column names and types
 * are the template's, so an app that already ran the template's migrations has nothing to
 * migrate.
 *
 * A table the app adds that holds a person's data references `user.id` with
 * `onDelete: "cascade"`, or is named in the app's account-purge list (see `./testing`).
 */
import { bigint, boolean, index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/* -------------------------------------------------------------------------- */
/*  better-auth core tables                                                    */
/*  Field shapes must match what better-auth's Drizzle adapter expects.        */
/*  The `account` table already carries OAuth token columns + `providerId`,    */
/*  so Google, Apple, Microsoft or any social provider needs no schema change. */
/* -------------------------------------------------------------------------- */

export const user = pgTable("user", {
	id: text("id").primaryKey(),
	name: text("name").notNull(),
	email: text("email").notNull().unique(),
	emailVerified: boolean("email_verified")
		.$defaultFn(() => false)
		.notNull(),
	image: text("image"),
	// Coarse app-level role for gating ("user" | "admin", ./roles.ts). Nobody can set their
	// own (`input: false` in ./user-fields.ts). Teams and organizations are left to each app.
	role: text("role").default("user").notNull(),
	// Which legal version this user accepted at sign-up, and when. Enforced server-side by
	// the sign-up gates (./hardening.ts).
	legalAcceptedVersion: text("legal_accepted_version"),
	legalAcceptedAt: timestamp("legal_accepted_at"),
	// better-auth's twoFactor plugin: true once an authenticator is verified.
	twoFactorEnabled: boolean("two_factor_enabled").default(false),
	createdAt: timestamp("created_at")
		.$defaultFn(() => new Date())
		.notNull(),
	updatedAt: timestamp("updated_at")
		.$defaultFn(() => new Date())
		.notNull(),
});

export const session = pgTable("session", {
	id: text("id").primaryKey(),
	expiresAt: timestamp("expires_at").notNull(),
	token: text("token").notNull().unique(),
	createdAt: timestamp("created_at").notNull(),
	updatedAt: timestamp("updated_at").notNull(),
	ipAddress: text("ip_address"),
	userAgent: text("user_agent"),
	userId: text("user_id")
		.notNull()
		.references(() => user.id, { onDelete: "cascade" }),
});

export const account = pgTable("account", {
	id: text("id").primaryKey(),
	accountId: text("account_id").notNull(),
	providerId: text("provider_id").notNull(),
	userId: text("user_id")
		.notNull()
		.references(() => user.id, { onDelete: "cascade" }),
	accessToken: text("access_token"),
	refreshToken: text("refresh_token"),
	idToken: text("id_token"),
	accessTokenExpiresAt: timestamp("access_token_expires_at"),
	refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
	scope: text("scope"),
	password: text("password"),
	createdAt: timestamp("created_at").notNull(),
	updatedAt: timestamp("updated_at").notNull(),
});

export const verification = pgTable("verification", {
	id: text("id").primaryKey(),
	identifier: text("identifier").notNull(),
	value: text("value").notNull(),
	expiresAt: timestamp("expires_at").notNull(),
	createdAt: timestamp("created_at").$defaultFn(() => new Date()),
	updatedAt: timestamp("updated_at").$defaultFn(() => new Date()),
});

/* -------------------------------------------------------------------------- */
/*  Sign-in hardening (typescript-template#161)                                */
/* -------------------------------------------------------------------------- */

// better-auth's rate-limit counters (`rateLimit.storage: "database"`). The default store is
// in memory, which on Lambda is one counter per instance that resets on every cold start.
export const rateLimit = pgTable("rate_limit", {
	id: text("id").primaryKey(),
	key: text("key").notNull().unique(),
	count: integer("count").notNull(),
	lastRequest: bigint("last_request", { mode: "number" }).notNull(),
});

// better-auth's twoFactor plugin. Secret and backup codes are encrypted with the auth secret
// by the plugin.
export const twoFactor = pgTable(
	"two_factor",
	{
		id: text("id").primaryKey(),
		secret: text("secret").notNull(),
		backupCodes: text("backup_codes").notNull(),
		userId: text("user_id")
			.notNull()
			.references(() => user.id, { onDelete: "cascade" }),
		verified: boolean("verified").default(true),
		failedVerificationCount: integer("failed_verification_count").default(0),
		lockedUntil: timestamp("locked_until"),
	},
	(table) => [
		index("two_factor_secret_idx").on(table.secret),
		index("two_factor_user_id_idx").on(table.userId),
	],
);

// Sign-up invitations while public sign-up is closed (./signup-invite.ts). Only a SHA-256 of
// the code is kept; the code itself is shown once, when issued.
export const signupInvite = pgTable("signup_invite", {
	id: text("id")
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	codeHash: text("code_hash").notNull().unique(),
	// When set, only this address (lower case) may use it.
	email: text("email"),
	note: text("note"),
	expiresAt: timestamp("expires_at").notNull(),
	usedAt: timestamp("used_at"),
	usedEmail: text("used_email"),
	revokedAt: timestamp("revoked_at"),
	createdAt: timestamp("created_at")
		.$defaultFn(() => new Date())
		.notNull(),
});

/** The tables better-auth's Drizzle adapter reads, by the model names it uses. */
export const authTables = {
	user,
	session,
	account,
	verification,
	rateLimit,
	twoFactor,
} as const;

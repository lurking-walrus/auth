/**
 * A stand-in for an app's schema in this package's own tests: the auth tables re-exported,
 * as an app does, plus two tables of the kind an app adds. `note` belongs to a user and
 * cascades; `contact_message` names a person by email with no foreign key (the template's
 * support messages), so the app deletes it in `deleteAccountData`.
 */
import { pgTable, text } from "drizzle-orm/pg-core";
import { user } from "../schema";

export * from "../schema";

export const note = pgTable("note", {
	id: text("id")
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	userId: text("user_id")
		.notNull()
		.references(() => user.id, { onDelete: "cascade" }),
	title: text("title").notNull(),
});

export const contactMessage = pgTable("contact_message", {
	id: text("id")
		.primaryKey()
		.$defaultFn(() => crypto.randomUUID()),
	email: text("email").notNull(),
	message: text("message").notNull(),
});

/** The fixture app's purge lists, as an app keeps them. */
export const APP_EXPLICITLY_PURGED: Record<string, string> = {
	contact_message:
		"Messages may come from signed-out visitors, so they carry an email, not a user id. Rows from the account's email go.",
};

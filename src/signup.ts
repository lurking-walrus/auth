import { count } from "drizzle-orm";
import { type DatabaseSource, resolveDatabase } from "./database";
import { user } from "./schema";

/**
 * Whether anyone may sign up without an invitation (typescript-template#161). Off by default
 * (`signupEnabled`). With it off, a brand-new install still lets its first account sign up,
 * so the owner can always get in; after that, only invitations do.
 */
export function publicSignupOpen(options: {
	enabled: boolean;
	database: DatabaseSource;
	userTable?: typeof user;
}) {
	const table = options.userTable ?? user;
	return async (): Promise<boolean> => {
		if (options.enabled) return true;
		const rows = await resolveDatabase(options.database).select({ n: count() }).from(table);
		return Number(rows[0]?.n ?? 0) === 0;
	};
}

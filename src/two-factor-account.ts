import { and, eq } from "drizzle-orm";
import { type DatabaseSource, resolveDatabase } from "./database";
import { account } from "./schema";

/**
 * Whether the account has an email-and-password login. Two-factor steps ask for the
 * password only then; an account made with Google, Apple or Microsoft has none (ADR-0030).
 */
export async function hasPasswordLogin(database: DatabaseSource, userId: string): Promise<boolean> {
	const [row] = await resolveDatabase(database)
		.select({ id: account.id })
		.from(account)
		.where(and(eq(account.userId, userId), eq(account.providerId, "credential")))
		.limit(1);
	return Boolean(row);
}

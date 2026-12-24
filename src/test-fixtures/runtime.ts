import type { TestDb } from "./db";

/** What the fixture app's routes read: the test sets the database and who is signed in. */
export const runtime = {
	db: undefined as unknown as TestDb,
	signedIn: null as null | { id: string; email: string },
};

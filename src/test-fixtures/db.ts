import { createTestDb as createKitTestDb, insertUser as kitInsertUser } from "../testing/db";
import * as schema from "./app-schema";

/** A fresh PGlite database with the fixture app's tables. */
export type TestDb = Awaited<ReturnType<typeof createTestDb>>;

export function createTestDb() {
	return createKitTestDb({ schema });
}

export function insertUser(db: TestDb, email: string) {
	return kitInsertUser(db, email);
}

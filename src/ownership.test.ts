import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { assertOwnedRefs, NotOwnedError, type OwnedTable, ownedBy } from "./ownership";
import * as schema from "./test-fixtures/app-schema";
import { createTestDb, insertUser, type TestDb } from "./test-fixtures/db";

/** Ownership helpers against real Postgres (PGlite), using an app's `note` table as the example. */
describe("ownership (ADR-0031)", () => {
	let db: TestDb;
	let alice: string;
	let bob: string;
	beforeAll(async () => {
		db = await createTestDb();
		alice = await insertUser(db, "alice@example.com");
		bob = await insertUser(db, "bob@example.com");
		for (const [id, userId] of [
			["note_alice", alice],
			["note_bob", bob],
		] as const) {
			await db.insert(schema.note).values({ id, userId, title: `Note ${id}` });
		}
	});

	it("ownedBy scopes a read to the owner", async () => {
		const rows = await db
			.select()
			.from(schema.note)
			.where(ownedBy(schema.note.userId, bob, eq(schema.note.id, "note_alice")));
		expect(rows).toEqual([]);
		const own = await db.select().from(schema.note).where(ownedBy(schema.note.userId, alice));
		expect(own.map((r) => r.id)).toEqual(["note_alice"]);
	});

	it("assertOwnedRefs reads another account's id as not found, and skips empty ids", async () => {
		const table = schema.note as unknown as OwnedTable;
		await expect(
			assertOwnedRefs(db, alice, [{ table, label: "Note", id: "note_alice" }]),
		).resolves.toBeUndefined();
		await expect(
			assertOwnedRefs(db, bob, [{ table, label: "Note", id: "note_alice" }]),
		).rejects.toThrow(new NotOwnedError("Note not found"));
		await expect(
			assertOwnedRefs(db, bob, [{ table, label: "Note", id: "note_nope" }]),
		).rejects.toThrow("Note not found");
		await expect(
			assertOwnedRefs(db, bob, [{ table, label: "Note", id: null }]),
		).resolves.toBeUndefined();
	});
});

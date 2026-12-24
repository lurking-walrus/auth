"use server";

import { eq } from "drizzle-orm";
import { assertOwnedRefs, NotOwnedError, type OwnedTable } from "../../ownership";
import { note } from "../app-schema";
import { runtime } from "../runtime";

/** Renames one of the signed-in account's notes. */
export async function renameNote(input: { id: string; title: string }) {
	if (!runtime.signedIn) return { serverError: "signed out" };
	try {
		await assertOwnedRefs(runtime.db, runtime.signedIn.id, [
			{ table: note as unknown as OwnedTable, label: "Note", id: input.id },
		]);
	} catch (error) {
		if (error instanceof NotOwnedError) return { serverError: error.message };
		throw error;
	}
	await runtime.db.update(note).set({ title: input.title }).where(eq(note.id, input.id));
	return { data: { id: input.id } };
}

import { ownedBy } from "../../../../ownership";
import { note } from "../../../app-schema";
import { runtime } from "../../../runtime";

/** The signed-in account's notes. */
export async function GET() {
	if (!runtime.signedIn) return Response.json({ error: "Unauthorized" }, { status: 401 });
	const rows = await runtime.db
		.select()
		.from(note)
		.where(ownedBy(note.userId, runtime.signedIn.id));
	return Response.json({ notes: rows.map((r) => ({ id: r.id, title: r.title })) });
}

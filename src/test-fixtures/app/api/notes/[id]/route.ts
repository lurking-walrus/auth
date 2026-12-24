import { eq } from "drizzle-orm";
import { ownedBy } from "../../../../../ownership";
import { note } from "../../../../app-schema";
import { runtime } from "../../../../runtime";

/** Deletes one of the signed-in account's notes; another account's id reads as not found. */
export const DELETE = async (_request: Request, ctx: { params: Promise<{ id: string }> }) => {
	if (!runtime.signedIn) return Response.json({ error: "Unauthorized" }, { status: 401 });
	const { id } = await ctx.params;
	const gone = await runtime.db
		.delete(note)
		.where(ownedBy(note.userId, runtime.signedIn.id, eq(note.id, id)))
		.returning({ id: note.id });
	return gone.length ? Response.json({ deleted: true }) : Response.json({}, { status: 404 });
};

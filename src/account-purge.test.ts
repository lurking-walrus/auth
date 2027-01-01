import { eq } from "drizzle-orm";
import { afterEach, expect, it, vi } from "vitest";
import { purgeAuthRows } from "./index";
import * as schema from "./test-fixtures/app-schema";
import { createTestDb, insertUser } from "./test-fixtures/db";
import { Browser, packageApp, stubGoogle } from "./test-fixtures/google-apps";

afterEach(() => {
	vi.unstubAllGlobals();
});

it("removes the state of linking a provider to the account, and no one else's", async () => {
	const db = await createTestDb();
	stubGoogle();
	const app = packageApp(db);
	/** A person part-way through connecting Google, as better-auth leaves it. */
	const linking = async (email: string) => {
		const browser = new Browser(app);
		expect((await browser.signUp(email)).status).toBe(200);
		await browser.start("/link-social", browser.link());
		const [person] = await db.select().from(schema.user).where(eq(schema.user.email, email));
		return { id: person?.id ?? "", email };
	};
	const gone = await linking("gone@example.com");
	const kept = await linking("kept@example.com");
	const states = async () =>
		(await db.select().from(schema.verification)).filter((row) => row.value.includes('"link"'));
	const before = await states();
	expect(before).toHaveLength(2);
	const keptState = before.find((row) => JSON.parse(row.value).link.userId === kept.id);

	// Rows that merely contain the id: another account's link state, and values that aren't one.
	const lookalikes = {
		"other-link": JSON.stringify({
			link: { userId: kept.id, email: kept.email },
			callbackURL: `/from/${gone.id}`,
		}),
		"longer-id": JSON.stringify({ link: { userId: `${gone.id}x` } }),
		"not-in-link": JSON.stringify({ userId: gone.id }),
		"not-json": `note about ${gone.id}`,
		"json-null": `null ${gone.id}`,
	};
	for (const [identifier, value] of Object.entries(lookalikes)) {
		await db.insert(schema.verification).values({
			id: identifier,
			identifier,
			value,
			expiresAt: new Date(Date.now() + 60_000),
		});
	}

	await purgeAuthRows(db, gone);

	const left = await db.select().from(schema.verification);
	expect(left.map((row) => row.identifier).sort()).toEqual(
		[...Object.keys(lookalikes), keptState?.identifier].sort(),
	);
	expect((await db.select().from(schema.user)).map((u) => u.id)).toEqual([kept.id]);
});

it("runs again after it has finished, and leaves other rows alone", async () => {
	const db = await createTestDb();
	const id = await insertUser(db, "a@example.com");
	await insertUser(db, "b@example.com");
	await purgeAuthRows(db, { id, email: "a@example.com" });
	await purgeAuthRows(db, { id, email: "a@example.com" });
	expect((await db.select().from(schema.user)).map((u) => u.email)).toEqual(["b@example.com"]);
});

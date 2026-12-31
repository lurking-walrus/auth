import { eq } from "drizzle-orm";
import { describe } from "vitest";
import { createCliAuth } from "../../cli/server";
import * as cliSchema from "../../cli-schema";
import * as authSchema from "../../schema";
import { defineCliAuthSuite } from "../../testing/cli-auth";
import { createTestDb, type TestDb } from "../../testing/db";

const schema = { ...authSchema, ...cliSchema };
let shared: Promise<TestDb<typeof schema>> | undefined;

async function wiring() {
	shared ??= createTestDb({ schema });
	const db = await shared;
	const cli = createCliAuth({ name: "test-app", db });
	return {
		cli,
		db,
		token: cli.token,
		revoke: cli.revoke,
		whoami: cli.withCliBearer((_request, user) => Response.json({ user })),
	};
}

// Its own sign-out route forgets whose device it is.
describe("cli-sign-out-unscoped", () => {
	defineCliAuthSuite({
		setup: async () => {
			const h = await wiring();
			return {
				...h,
				signOutDevice: async (_token: string, id: string) => {
					await h.db
						.update(cliSchema.cliSession)
						.set({ revokedAt: new Date() })
						.where(eq(cliSchema.cliSession.id, id));
					return new Response(null, { status: 200 });
				},
			};
		},
	});
});

// Its revoke route answers but ends nothing.
describe("cli-logout-ignored", () => {
	defineCliAuthSuite({
		setup: async () => ({ ...(await wiring()), revoke: () => Response.json({}) }),
	});
});

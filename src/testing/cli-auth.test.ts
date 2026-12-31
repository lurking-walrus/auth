import { createCliAuth } from "../cli/server";
import * as cliSchema from "../cli-schema";
import * as authSchema from "../schema";
import { defineCliAuthSuite } from "./cli-auth";
import { createTestDb, type TestDb } from "./db";

const schema = { ...authSchema, ...cliSchema };
let shared: Promise<TestDb<typeof schema>> | undefined;

defineCliAuthSuite({
	setup: async () => {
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
	},
});

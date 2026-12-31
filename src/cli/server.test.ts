import { describe, expect, it } from "vitest";
import * as cliSchema from "../cli-schema";
import * as authSchema from "../schema";
import { createTestDb, insertUser } from "../testing/db";
import { OOB_REDIRECT_URI, pkceChallenge } from "./protocol";
import { createCliAuth } from "./server";

const VERIFIER = "v".repeat(43);
const query = {
	response_type: "code",
	client_id: "my-app-cli",
	redirect_uri: OOB_REDIRECT_URI,
	code_challenge: pkceChallenge(VERIFIER),
	code_challenge_method: "S256",
	state: "state-1234",
};

async function setup() {
	const db = await createTestDb({ schema: { ...authSchema, ...cliSchema } });
	const id = await insertUser(db, "ada@example.com");
	return { db, id };
}

function exchange(cli: ReturnType<typeof createCliAuth>, code: string) {
	return cli.token(
		new Request("http://localhost:3000/api/v1/oauth/token", {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({
				grant_type: "authorization_code",
				client_id: "my-app-cli",
				code,
				code_verifier: VERIFIER,
				redirect_uri: OOB_REDIRECT_URI,
			}),
		}),
	);
}

describe("createCliAuth", () => {
	it("requires two-factor to approve and to use a token, unless the app turned it off", async () => {
		const { db, id } = await setup();
		const strict = createCliAuth({ name: "my-app", db });
		expect(await strict.decide({ id }, { query, approve: true })).toMatchObject({ ok: false });

		const open = createCliAuth({ name: "my-app", db, requireTwoFactor: false });
		const decision = await open.decide({ id }, { query, approve: true });
		if (!("code" in decision)) throw new Error("no code");
		const answered = await exchange(open, decision.code.toLowerCase());
		const pair = (await answered.json()) as { access_token: string };
		const request = new Request("http://localhost:3000/api/v1/me", {
			headers: { authorization: `Bearer ${pair.access_token}` },
		});
		expect((await open.authenticate(request))?.id).toBe(id);

		const answer = await strict.withCliBearer(() => Response.json({}))(request);
		expect(answer.status).toBe(403);
		expect(await answer.json()).toMatchObject({ code: "two_factor_required" });
	});

	it("approves nothing for a request that isn't the CLI's, and cancels without a code", async () => {
		const { db, id } = await setup();
		const cli = createCliAuth({ name: "my-app", db, requireTwoFactor: false });
		const evil = { ...query, redirect_uri: "https://evil.example.com/cb" };
		expect(await cli.decide({ id }, { query: evil, approve: true })).toMatchObject({ ok: false });
		expect(await cli.decide({ id }, { query, approve: false })).toEqual({ ok: true, denied: true });
		expect(await db.select().from(cliSchema.cliAuthCode)).toEqual([]);
	});
});

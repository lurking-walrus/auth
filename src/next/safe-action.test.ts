import { createSafeActionClient } from "next-safe-action";
import { describe, expect, expectTypeOf, it } from "vitest";
import { z } from "zod";
import { createActionClients, SIGNED_OUT_MESSAGE } from "./safe-action";

type User = { id: string; role: string };

const state = { user: null as User | null };
const helpers = {
	getSession: async () => (state.user ? { user: state.user } : null),
	twoFactorRequired: () => false,
};
const input = z.object({ title: z.string() });

describe("createActionClients with the app's own base client", () => {
	it("keeps handleServerError, the base's middleware and every type", async () => {
		const base = createSafeActionClient({
			handleServerError: (error) => ({ code: error.message }),
		}).use(({ next }) => next({ ctx: { requestId: "r1" } }));
		const { actionClient, authActionClient, adminActionClient } = createActionClients(helpers, {
			base,
		});

		const rename = authActionClient.inputSchema(input).action(async ({ parsedInput, ctx }) => {
			expectTypeOf(parsedInput).toEqualTypeOf<{ title: string }>();
			expectTypeOf(ctx.user).toEqualTypeOf<User>();
			expectTypeOf(ctx.requestId).toEqualTypeOf<string>();
			return `${ctx.user.id}:${ctx.requestId}:${parsedInput.title}`;
		});
		adminActionClient.inputSchema(input).action(async ({ parsedInput, ctx }) => {
			expectTypeOf(parsedInput.title).toEqualTypeOf<string>();
			expectTypeOf(ctx.user).toEqualTypeOf<User>();
		});
		actionClient.action(async ({ ctx }) => {
			expectTypeOf(ctx.requestId).toEqualTypeOf<string>();
			expectTypeOf(ctx).not.toHaveProperty("user");
		});

		state.user = null;
		const refused = await rename({ title: "t" });
		expectTypeOf(refused.serverError).toEqualTypeOf<{ code: string } | undefined>();
		expectTypeOf(refused.data).toEqualTypeOf<string | undefined>();
		expect(refused.serverError).toEqual({ code: SIGNED_OUT_MESSAGE });
		state.user = { id: "u1", role: "user" };
		expect((await rename({ title: "t" })).data).toBe("u1:r1:t");
	});

	it("types a base whose handleServerError is written in place", () => {
		const { authActionClient } = createActionClients(helpers, {
			base: createSafeActionClient({ handleServerError: (error) => error.message }),
		});
		const action = authActionClient.inputSchema(input).action(async ({ parsedInput, ctx }) => {
			expectTypeOf(parsedInput).toEqualTypeOf<{ title: string }>();
			expectTypeOf(ctx.user).toEqualTypeOf<User>();
		});
		type Result = Awaited<ReturnType<typeof action>>;
		expectTypeOf<Result["serverError"]>().toEqualTypeOf<string | undefined>();
	});

	it("types the clients without a base, or with a bare one, as before", () => {
		const plain = createActionClients(helpers);
		const bare = createActionClients(helpers, { base: createSafeActionClient() });
		type DefaultClient = ReturnType<typeof createSafeActionClient>;
		expectTypeOf(plain.actionClient).toEqualTypeOf<DefaultClient>();
		expectTypeOf(bare.actionClient).toEqualTypeOf<DefaultClient>();
		expectTypeOf<
			ReturnType<typeof createActionClients>["actionClient"]
		>().toEqualTypeOf<DefaultClient>();
		plain.authActionClient
			.metadata(undefined)
			.inputSchema(input)
			.action(async ({ parsedInput, ctx }) => {
				expectTypeOf(parsedInput).toEqualTypeOf<{ title: string }>();
				expectTypeOf(ctx.user).toEqualTypeOf<User>();
			});
	});
});

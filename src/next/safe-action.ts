/**
 * The template's next-safe-action clients (src/lib/safe-action.ts) as a factory over the
 * session helpers:
 *
 *   export const { actionClient, authActionClient, adminActionClient } =
 *     createActionClients(helpers);
 *
 * Pass `{ base }` to build them on the app's own client (`handleServerError`, its own
 * middleware): the three keep that client's types.
 */
import {
	createSafeActionClient,
	type SafeActionClient,
	type ValidationErrorsFormat,
} from "next-safe-action";
import { hasRole, ROLE_REQUIRED_MESSAGE } from "../roles";
import { needsTwoFactorSetup, TWO_FACTOR_REQUIRED_MESSAGE } from "../two-factor-policy";

export const SIGNED_OUT_MESSAGE = "You must be signed in to do that.";

type SessionSource<U extends object> = {
	getSession: () => Promise<{ user: U } | null>;
	twoFactorRequired: () => boolean;
};

type DefaultClient = ReturnType<typeof createSafeActionClient>;

/** A Standard Schema, as next-safe-action takes one. */
type Schema = Parameters<DefaultClient["outputSchema"]>[0];

function buildClients<U extends object>(helpers: SessionSource<U>, actionClient: DefaultClient) {
	/**
	 * Action client that requires an authenticated user. The session's user is available as
	 * `ctx.user` inside the action. Throws (surfaced as the action's error) rather than
	 * redirecting, so callers can show an inline message. Refuses a user who still has to set
	 * up two-factor sign-in (ADR-0030).
	 */
	const authActionClient = actionClient.use(async ({ next }) => {
		const session = await helpers.getSession();
		if (!session?.user) throw new Error(SIGNED_OUT_MESSAGE);
		if (needsTwoFactorSetup(session.user, helpers.twoFactorRequired())) {
			throw new Error(TWO_FACTOR_REQUIRED_MESSAGE);
		}
		return next({ ctx: { user: session.user } });
	});

	/**
	 * Action client for admins only (ADR-0031): `authActionClient` plus a role check. The
	 * role is read from the session, which reads the `user.role` column on every request.
	 */
	const adminActionClient = authActionClient.use(async ({ next, ctx }) => {
		if (!hasRole(ctx.user, "admin")) throw new Error(ROLE_REQUIRED_MESSAGE);
		return next({ ctx });
	});

	return { actionClient, authActionClient, adminActionClient };
}

/** The clients over next-safe-action's default client. */
type DefaultClients<U extends object> = ReturnType<typeof buildClients<U>>;

export function createActionClients<U extends object>(
	helpers: SessionSource<U>,
	options?: { base?: DefaultClient },
): DefaultClients<U>;
// The app's own client. Each type parameter is inferred from `base` and carried over, with the
// session's user added to `ctx`. It can't use `useValidated()` yet: `use()` has to come first.
export function createActionClients<
	U extends object,
	ServerError,
	ErrorsFormat extends ValidationErrorsFormat | undefined,
	MetadataSchema extends Schema | undefined,
	Metadata,
	HasMetadata extends boolean,
	Ctx extends object,
	InputSchemaFn extends ((clientInput?: unknown) => Promise<Schema>) | undefined,
	InputSchema extends Schema | undefined,
	OutputSchema extends Schema | undefined,
	const BindArgsSchemas extends readonly Schema[],
	ShapedErrors,
	ThrowsValidationErrors extends boolean,
	PreValidationCtx extends object,
>(
	helpers: SessionSource<U>,
	options: {
		base: SafeActionClient<
			ServerError,
			ErrorsFormat,
			MetadataSchema,
			Metadata,
			HasMetadata,
			Ctx,
			InputSchemaFn,
			InputSchema,
			OutputSchema,
			BindArgsSchemas,
			ShapedErrors,
			ThrowsValidationErrors,
			false,
			PreValidationCtx
		>;
	},
): {
	actionClient: SafeActionClient<
		ServerError,
		ErrorsFormat,
		MetadataSchema,
		Metadata,
		HasMetadata,
		Ctx,
		InputSchemaFn,
		InputSchema,
		OutputSchema,
		BindArgsSchemas,
		ShapedErrors,
		ThrowsValidationErrors,
		false,
		PreValidationCtx
	>;
	authActionClient: SafeActionClient<
		ServerError,
		ErrorsFormat,
		MetadataSchema,
		Metadata,
		HasMetadata,
		Ctx & { user: U },
		InputSchemaFn,
		InputSchema,
		OutputSchema,
		BindArgsSchemas,
		ShapedErrors,
		ThrowsValidationErrors,
		false,
		PreValidationCtx & { user: U }
	>;
	adminActionClient: SafeActionClient<
		ServerError,
		ErrorsFormat,
		MetadataSchema,
		Metadata,
		HasMetadata,
		Ctx & { user: U },
		InputSchemaFn,
		InputSchema,
		OutputSchema,
		BindArgsSchemas,
		ShapedErrors,
		ThrowsValidationErrors,
		false,
		PreValidationCtx & { user: U }
	>;
};
// The first signature again: `ReturnType<typeof createActionClients>` reads the last one.
export function createActionClients<U extends object>(
	helpers: SessionSource<U>,
	options?: { base?: DefaultClient },
): DefaultClients<U>;
export function createActionClients<U extends object>(
	helpers: SessionSource<U>,
	options: { base?: unknown } = {},
) {
	// The middleware is the same whatever the client's types are; the signatures above carry them.
	const base = options.base as DefaultClient | undefined;
	return buildClients(helpers, base ?? createSafeActionClient());
}

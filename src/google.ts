/**
 * `@kornorg/auth/google`: Continue with Google for an app that calls `betterAuth()` itself,
 * with the same rules `createAuth()` applies: a sign-in never creates an account, a sign-up
 * needs the current Terms and passes the app's own sign-up switch, Google links to an
 * existing account only when both sides have a verified email, and the app says whether an
 * unverified address gets a session.
 *
 *   const google = googleSignIn({
 *     clientId, clientSecret, legalVersion, requireEmailVerification, relay, isSignupAllowed,
 *   });
 *
 *   betterAuth({
 *     socialProviders: google.socialProviders,
 *     account: google.account,
 *     user: { additionalFields: { ...google.userFields } },
 *     plugins: [...google.plugins, nextCookies()],
 *   });
 */
import type { BetterAuthOptions, BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { serverSetFields, termsEditRefusal } from "./account-rules";
import { type GoogleRelay, googleRelayPlugin, googleRelayRefusal } from "./google-relay";
import { ACCOUNT_HARDENING, socialProvidersFrom } from "./hardening";
import { type SignInMethodsOptions, signInMethods } from "./link-accounts";
import { socialSignUpGate, stampSocialSignUpConsent } from "./social-sign-up-gate";
import { USER_ADDITIONAL_FIELDS } from "./user-fields";

export { signInMethodsWiringProblems } from "./link-accounts";
export type { GoogleRelay, SignInMethodsOptions };

export type GoogleSignInOptions = {
	/** Google is registered only when both the id and the secret are set. */
	clientId: string | undefined;
	clientSecret: string | undefined;
	/** The Terms version a Google sign-up must carry. */
	legalVersion: string;
	/**
	 * Refuse a session while the account's email is unverified, as
	 * `emailAndPassword.requireEmailVerification` does for a password: pass the same value.
	 * With it on, set `emailVerification.sendVerificationEmail`, or nobody can verify.
	 * Required, so the rule can't be dropped by leaving it out.
	 */
	requireEmailVerification: boolean;
	/** Use the shared client's fixed redirect address. Leave out with the app's own client. */
	relay?: GoogleRelay;
	/**
	 * Whether this sign-up may go ahead: `() => true` for an app anyone may join,
	 * `() => false` while sign-up is closed, or a check of the invitation code the sign-up
	 * page sent. Required, so a closed app can't be opened by leaving it out.
	 */
	isSignupAllowed: (inviteCode?: unknown) => boolean | Promise<boolean>;
	/** The app's own rules for connecting sign-in methods. */
	signInMethods?: SignInMethodsOptions;
};

/** A plugin as far as an app's `$Infer` types care: it adds no fields. */
type GooglePlugin = Pick<BetterAuthPlugin, "id" | "init" | "hooks">;

/**
 * The parts an app spreads into its own `betterAuth()` options. The user-create hook, which
 * stamps the Terms consent or refuses the account, comes with `plugins`, beside any
 * `databaseHooks` of the app's own.
 */
export function googleSignIn(options: GoogleSignInOptions) {
	const { clientId, clientSecret, legalVersion, relay, isSignupAllowed } = options;
	const { requireEmailVerification } = options;
	if (!legalVersion) throw new Error("googleSignIn: `legalVersion` is required.");
	if (typeof isSignupAllowed !== "function") {
		throw new Error("googleSignIn: `isSignupAllowed` is required.");
	}
	if (typeof requireEmailVerification !== "boolean") {
		throw new Error("googleSignIn: `requireEmailVerification` is required.");
	}
	const badRelay = relay && googleRelayRefusal(relay);
	if (badRelay) throw new Error(`googleSignIn: ${badRelay}.`);

	const relayPlugin = relay ? googleRelayPlugin(relay) : null;
	const guard: GooglePlugin = {
		id: "google-sign-up-guard",
		init: (ctx) => {
			// better-auth drops a field it doesn't know, so the consent would be lost silently.
			const known = ctx.tables.user?.fields;
			if (!known?.legalAcceptedVersion || !known.legalAcceptedAt) {
				throw new Error(
					"googleSignIn: add `userFields` to `user.additionalFields`, and the two columns to the user table.",
				);
			}
			return {
				...relayPlugin?.init(ctx),
				options: {
					databaseHooks: {
						user: { create: { before: stampSocialSignUpConsent(legalVersion) } },
					},
				},
			};
		},
		hooks: {
			before: [
				{
					matcher: (ctx) => ctx.path === "/update-user" || ctx.path === "/sign-up/email",
					handler: createAuthMiddleware(async (ctx) => {
						const refusal = termsEditRefusal(ctx.path, ctx.body);
						if (refusal) throw new APIError("BAD_REQUEST", { message: refusal });
						const body = ctx.body as Record<string, unknown> | undefined;
						// An email sign-up that records consent gets the server's time for it.
						if (ctx.path === "/sign-up/email" && body?.legalAcceptedVersion !== undefined) {
							return { context: { body: serverSetFields(ctx.path) ?? {} } };
						}
					}),
				},
			],
			...(relayPlugin ? { after: relayPlugin.hooks.after } : {}),
		},
	};
	const gate: GooglePlugin = socialSignUpGate({
		legalVersion,
		isSignupAllowed: async (invite) => (await isSignupAllowed(invite)) === true,
	});

	const { google } = socialProvidersFrom(
		{ google: { clientId, clientSecret, relay } },
		requireEmailVerification,
	);
	return {
		/** `{ google }`, or empty without both credentials. */
		socialProviders: (google ? { google } : {}) satisfies BetterAuthOptions["socialProviders"],
		/** Linking only between verified emails, and provider tokens stored encrypted. */
		account: ACCOUNT_HARDENING,
		/** Spread into `user.additionalFields`. */
		userFields: {
			legalAcceptedVersion: USER_ADDITIONAL_FIELDS.legalAcceptedVersion,
			legalAcceptedAt: USER_ADDITIONAL_FIELDS.legalAcceptedAt,
		},
		/** The Terms and sign-up checks, and connecting sign-in methods (`/sign-in-methods`). */
		plugins: [gate, guard, signInMethods(options.signInMethods)] as [
			GooglePlugin,
			GooglePlugin,
			ReturnType<typeof signInMethods>,
		],
	};
}

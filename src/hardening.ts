/**
 * The sign-in hardening every app gets from this package (typescript-template#161), as one
 * factory so `createAuth()` and the integration tests (hardening.test.ts) build the same
 * thing:
 *
 *  - sign-up is closed unless `signupEnabled` is on, apart from a new install's first
 *    account; invitations (`createInvite()`, the template's `pnpm invite:create`) let one
 *    person in at a time;
 *  - a Google, Apple or Microsoft sign-in never creates an account by itself
 *    (`disableImplicitSignUp`):
 *    only the sign-up page can, after its Terms checkbox, and the same switch and invitation
 *    rules apply as for the email form;
 *  - a social account links to an existing one only when both sides have a verified email;
 *  - rate limits are counted in the database, so they hold across Lambda instances;
 *  - a password reset signs out every other session;
 *  - a provider's access and refresh tokens are stored encrypted with the auth secret;
 *  - two-factor sign-in (TOTP + backup codes), also after Google or Apple, required by
 *    default (`requireTwoFactor`, ADR-0030; two-factor.ts, two-factor-policy.ts).
 *
 * `twoFactor: false` and `rateLimit` let an app narrow the last two; the defaults are the above.
 */
import type { BetterAuthOptions, BetterAuthPlugin } from "better-auth";
import { getOAuthState } from "better-auth/api";
import type { DatabaseSource } from "./database";
import { type GoogleRelay, googleRelayPlugin } from "./google-relay";
import { mergeRateRules, type RateLimitOptions } from "./rate-rules";
import type { signupInvite, user } from "./schema";
import { publicSignupOpen } from "./signup";
import { admitSignup, emailSignUpGate, redeemInviteOnCreate } from "./signup-invite";
import { createDatabaseInviteStore } from "./signup-invite-store";
import { socialSignUpGate, stampSocialSignUpConsent } from "./social-sign-up-gate";
import {
	authenticatorLabel,
	refuseEnrolledSessions,
	twoFactorPlugins,
	twoFactorRecords,
} from "./two-factor";

export type SocialCredentials = {
	/** `relay` is deprecated: give each app its own Google client (README). */
	google?: { clientId?: string; clientSecret?: string; relay?: GoogleRelay };
	apple?: { clientId?: string; clientSecret?: string };
	/** Microsoft Entra ID. `tenantId` defaults to better-auth's "common". */
	microsoft?: { clientId?: string; clientSecret?: string; tenantId?: string };
};

/** A provider is registered only with both its id and secret, and never signs up by itself. */
export function socialProvidersFrom(
	credentials: SocialCredentials,
	/** better-auth's per-provider rule, for Google: no session while the address is unverified. */
	requireGoogleEmailVerification: boolean,
) {
	const { google, apple, microsoft } = credentials;
	return {
		...(google?.clientId && google.clientSecret
			? {
					google: {
						clientId: google.clientId,
						clientSecret: google.clientSecret,
						disableImplicitSignUp: true,
						requireEmailVerification: requireGoogleEmailVerification,
						// The person may be signed in to several Google accounts; let them choose.
						prompt: "select_account" as const,
						...(google.relay ? { redirectURI: google.relay.redirectURI } : {}),
					},
				}
			: {}),
		...(apple?.clientId && apple.clientSecret
			? {
					apple: {
						clientId: apple.clientId,
						clientSecret: apple.clientSecret,
						disableImplicitSignUp: true,
					},
				}
			: {}),
		...(microsoft?.clientId && microsoft.clientSecret
			? {
					microsoft: {
						clientId: microsoft.clientId,
						clientSecret: microsoft.clientSecret,
						...(microsoft.tenantId ? { tenantId: microsoft.tenantId } : {}),
						disableImplicitSignUp: true,
						// The person may be signed in to several Microsoft accounts; let them choose.
						prompt: "select_account" as const,
					},
				}
			: {}),
	};
}

/**
 * Spread into `emailAndPassword`. A reset means the old password may be known to someone
 * else, so every session of that account ends (typescript-template#161, finding 5).
 */
export const PASSWORD_RESET_POLICY = { revokeSessionsOnPasswordReset: true } as const;

/** Spread into `account`, here and in ./google.ts. */
export const ACCOUNT_HARDENING = {
	// A row written before this was on stays readable: better-auth returns a value
	// that isn't ciphertext as it is, and encrypts it at the next write.
	encryptOAuthTokens: true,
	accountLinking: {
		enabled: true,
		// Not "trusted": link only when the provider says the email is verified, and
		// the existing account has verified its own (blocks account pre-hijacking).
		trustedProviders: [] as string[],
		requireLocalEmailVerified: true,
		allowDifferentEmails: false,
	},
};

export function hardenedAuthOptions(options: {
	database: DatabaseSource;
	legalVersion: string;
	signupEnabled: boolean;
	social: SocialCredentials;
	/** `emailAndPassword.requireEmailVerification`, applied to Google too. */
	requireEmailVerification: boolean;
	/** The app's own URL; its host is the label an authenticator app shows. */
	appUrl: string | undefined;
	requireTwoFactor: boolean;
	/** False: no two-factor routes, and no session for an account that has it on. Default true. */
	twoFactor?: boolean;
	rateLimit?: RateLimitOptions;
	/** The app's own copies of the tables, when it has them. */
	tables?: { user?: typeof user; signupInvite?: typeof signupInvite };
}) {
	const isPublicSignupOpen = publicSignupOpen({
		enabled: options.signupEnabled,
		database: options.database,
		userTable: options.tables?.user,
	});
	const store = createDatabaseInviteStore(options.database, options.tables?.signupInvite);
	const admit = admitSignup({ isPublicSignupOpen, store });
	const twoFactorOff = options.twoFactor === false;
	const redeem = redeemInviteOnCreate({
		isPublicSignupOpen,
		store,
		stamp: stampSocialSignUpConsent(options.legalVersion),
		oauthServerContext: async () => (await getOAuthState())?.serverContext,
	});

	return {
		socialProviders: socialProvidersFrom(options.social, options.requireEmailVerification),
		account: ACCOUNT_HARDENING,
		databaseHooks: {
			user: {
				create: {
					// A provider-created account carries the consent the sign-up page collected,
					// or is refused; while sign-up is closed its invitation is spent here.
					before: async (data: Record<string, unknown>, ctx: unknown) =>
						redeem(data, ctx as { path?: string; body?: unknown } | null),
				},
			},
			...(twoFactorOff
				? {
						session: {
							create: {
								before: refuseEnrolledSessions({
									database: options.database,
									userTable: options.tables?.user,
								}),
							},
						},
					}
				: {}),
		},
		rateLimit: {
			enabled: options.rateLimit?.enabled ?? true,
			window: 60,
			max: 100,
			storage: "database" as const,
			customRules: mergeRateRules(options.rateLimit?.rules),
		},
		plugins: [
			emailSignUpGate({ legalVersion: options.legalVersion, admit }),
			socialSignUpGate({ legalVersion: options.legalVersion, isSignupAllowed: admit }),
			...(options.social.google?.relay ? [googleRelayPlugin(options.social.google.relay)] : []),
			...(twoFactorOff
				? [twoFactorRecords()]
				: twoFactorPlugins({
						issuer: authenticatorLabel(options.appUrl),
						required: options.requireTwoFactor,
					})),
		] satisfies BetterAuthPlugin[],
	} satisfies Partial<BetterAuthOptions>;
}

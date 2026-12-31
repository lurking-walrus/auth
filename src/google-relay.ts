/**
 * The Google relay (lurking-walrus/auth#32): one Google OAuth client has one fixed redirect
 * address, and a small relay there passes Google's answer on to the app that asked. The app is
 * named in front of `state` (`<app>~<state>`), and the relay takes it off again before it
 * sends the browser to `https://<app>/api/auth/callback/google`.
 *
 * Only the address Google sees changes. better-auth's stored state, state cookie and PKCE
 * verifier are its own, unprefixed, and the callback checks them as it always does.
 */
import { type BetterAuthPlugin, getAuthStateVerificationIdentifier } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";

/** @deprecated Give each app its own Google client. `relay` will be removed in a later version. */
export type GoogleRelay = {
	/** The fixed redirect address registered with Google, sent in place of the app's own. */
	redirectURI: string;
	/** This app's public host, such as `app.example.com`: where the relay sends the answer. */
	app: string;
};

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const BARE_HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+$|^localhost$/i;

/** Why this relay setting can't be used, or null. */
export function googleRelayRefusal(relay: GoogleRelay): string | null {
	let url: URL;
	try {
		url = new URL(relay.redirectURI);
	} catch {
		return "`relay.redirectURI` must be an absolute URL";
	}
	const local = url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname);
	if (url.protocol !== "https:" && !local) return "`relay.redirectURI` must be https";
	if (typeof relay.app !== "string" || !BARE_HOST.test(relay.app)) {
		return "`relay.app` must be a bare host such as `app.example.com` (no scheme, port or path)";
	}
	return null;
}

/**
 * Wraps the Google provider, so every route that builds a Google authorization URL (sign-in,
 * sign-up, `/link-social`, a popup plugin) names the app in `state`.
 */
export function googleRelayPlugin(relay: GoogleRelay) {
	const prefix = `${relay.app.toLowerCase()}~`;
	return {
		id: "google-relay",
		init: (ctx) => ({
			context: {
				socialProviders: ctx.socialProviders.map((provider) =>
					provider.id !== "google"
						? provider
						: {
								...provider,
								createAuthorizationURL: (
									data: Parameters<typeof provider.createAuthorizationURL>[0],
								) => provider.createAuthorizationURL({ ...data, state: prefix + data.state }),
							},
				),
			},
		}),
		hooks: {
			after: [
				{
					// `@better-auth/expo` sends a native app's browser through this route, which sets
					// the state cookie from the URL's `state`. It finds nothing under the prefixed one
					// and sets no cookie, so set it here, under the same conditions.
					matcher: (ctx) => ctx.path === "/expo-authorization-proxy",
					handler: createAuthMiddleware(async (ctx) => {
						// Only for a URL the route accepted and redirected to.
						const returned = ctx.context.returned as { statusCode?: number } | undefined;
						if (returned?.statusCode !== 302) return;
						const query = ctx.query as { authorizationURL: string; oauthState?: string };
						if (query.oauthState) return;
						const sent = new URL(query.authorizationURL).searchParams.get("state");
						if (!sent?.startsWith(prefix)) return;
						const state = sent.slice(prefix.length);
						const found = await ctx.context.internalAdapter.findVerificationValue(
							getAuthStateVerificationIdentifier(state),
						);
						if (!found || new Date(found.expiresAt) < new Date()) return;
						const cookie = ctx.context.createAuthCookie("state", { maxAge: 300 });
						await ctx.setSignedCookie(cookie.name, state, ctx.context.secret, cookie.attributes);
					}),
				},
			],
		},
	} satisfies BetterAuthPlugin;
}

import type { BetterAuthPlugin } from "better-auth";

/**
 * Everything the auth server needs for an Expo app (the template's ADR-0026). Pass the result
 * to `createAuth({ mobile })`, or spread its parts yourself.
 */

/**
 * A native app sends no `Origin` header, so better-auth's Expo client sends
 * `expo-origin` instead. Copy it across (never over a real `Origin`, which every
 * browser sends cross-origin) so the normal trusted-origin check applies to it.
 *
 * This is the email/password subset of the server plugin in `@better-auth/expo`,
 * kept here on purpose: depending on that package from the web app makes pnpm
 * install a second copy of Expo, which breaks native dependency checks. Adding
 * native social sign-in needs the full plugin (see the template's ADR-0026).
 */
export const expoOriginPlugin = {
	id: "expo-origin",
	async onRequest(request: Request) {
		const origin = request.headers.get("expo-origin");
		if (!origin || request.headers.get("origin")) return;
		try {
			// In place first: Next.js passes a NextRequest, which `new Request()`
			// cannot copy (it throws on a private field).
			request.headers.set("origin", origin);
			return { request };
		} catch {
			// Runtimes with immutable incoming headers need a copy.
			const headers = new Headers(request.headers);
			headers.set("origin", origin);
			return { request: new Request(request, { headers }) };
		}
	},
} satisfies BetterAuthPlugin;

export type MobileOptions = {
	/** The app's deep-link scheme (`expo.scheme` in app.json), without `://`. */
	appScheme: string;
	/**
	 * Also trust Expo Go (`exp://`). It matches *any* Expo project on any host, so pass true
	 * in development only, e.g. `development: env.NODE_ENV === "development"`.
	 */
	development?: boolean;
};

/**
 * The Expo plugin and the deep-link origins the auth server accepts, on top of its own base
 * URL. A custom-scheme entry only ever matches that scheme, so web origin and redirect
 * checks are unaffected.
 */
export function mobileAuth(options: MobileOptions) {
	const scheme = options.appScheme.replace(/:\/\/$/, "");
	if (!/^[a-z][a-z0-9+.-]*$/i.test(scheme)) {
		throw new Error(`mobileAuth: "${options.appScheme}" is not a URL scheme.`);
	}
	if (scheme === "exp" || scheme === "http" || scheme === "https") {
		throw new Error(`mobileAuth: "${scheme}" can't be the app's own scheme.`);
	}
	return {
		plugins: [expoOriginPlugin] as const,
		trustedOrigins: [`${scheme}://`, ...(options.development === true ? ["exp://"] : [])],
	};
}

/**
 * better-auth's `nextCookies()`, loaded on the first request instead of when the package is
 * imported, so an instance built with `nextCookies: false` never loads `better-auth/next-js`.
 * `createAuth()` is synchronous, so the plugin object is made here and each of its hooks hands
 * its call to the real one. `next-cookies.test.ts` fails if better-auth's gains a hook.
 */
import type { BetterAuthPlugin } from "better-auth";

type Handler = NonNullable<NonNullable<BetterAuthPlugin["hooks"]>["before"]>[number]["handler"];

export function nextCookies() {
	let loading: Promise<BetterAuthPlugin> | undefined;
	const load = () => {
		loading ??= import("better-auth/next-js").then((module) => module.nextCookies());
		return loading;
	};
	const forward = (when: "before" | "after") =>
		(async (context: never) => {
			const [hook] = (await load()).hooks![when]!;
			return hook!.handler(context);
		}) as unknown as Handler;
	return {
		id: "next-cookies" as const,
		hooks: {
			before: [
				{
					matcher: (context: { path?: string }) => context.path === "/get-session",
					handler: forward("before"),
				},
			],
			after: [{ matcher: () => true, handler: forward("after") }],
		},
	} satisfies BetterAuthPlugin;
}

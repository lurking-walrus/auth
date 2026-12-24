/**
 * `@kornorg/auth/next`: the Next.js side. Session helpers for pages, JSON routes and the
 * two-factor pages, the next-safe-action clients, and the route handler.
 */
export { toNextJsHandler } from "better-auth/next-js";
export { createActionClients, SIGNED_OUT_MESSAGE } from "./next/safe-action";
export {
	type AuthHelpers,
	type AuthHelpersOptions,
	type AuthLike,
	createAuthHelpers,
	type SessionOf,
} from "./next/session";

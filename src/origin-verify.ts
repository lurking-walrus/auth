/**
 * `@kornorg/auth/origin-verify`: the proof a CDN or edge proxy sends with a request, in
 * `x-origin-verify`, so the app can tell that the request came through it. Apart from
 * `./client-ip` so that infrastructure code (`sst.config.ts`, a deploy script) can work out
 * the same value without loading better-auth. Only `node:crypto`.
 */
import { createHmac } from "node:crypto";

/**
 * HMAC-SHA256 of `label`, keyed by the app's auth secret, in hex. It does not reveal the
 * secret. The label is used exactly as given, and the app and its infrastructure must pass
 * the same one: a changed label makes every request look unproven.
 */
export function originVerifyValue(secret: string, label: string): string {
	if (!secret) throw new Error("originVerifyValue: the secret is missing.");
	if (!label) throw new Error("originVerifyValue: the label is missing.");
	return createHmac("sha256", secret).update(label).digest("hex");
}

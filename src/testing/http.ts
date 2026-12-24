/**
 * Calling a better-auth instance the way a browser does: a cookie jar, a POST helper with an
 * Origin and a client address, and the code an authenticator app shows.
 */
import { createHmac } from "node:crypto";

/** A tiny cookie jar: what the browser would send back. */
export class CookieJar {
	private cookies = new Map<string, string>();
	take(response: Response) {
		for (const line of response.headers.getSetCookie()) {
			const pair = line.split(";")[0] ?? "";
			const at = pair.indexOf("=");
			const name = pair.slice(0, at).trim();
			const value = pair.slice(at + 1);
			if (/max-age=0/i.test(line) || value === "") this.cookies.delete(name);
			else this.cookies.set(name, value);
		}
	}
	header() {
		return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
	}
	has(fragment: string) {
		return [...this.cookies.keys()].some((k) => k.includes(fragment));
	}
}

export type AuthHandler = { handler: (request: Request) => Promise<Response> };

let clientAddress = 0;

/** A fresh client address per call, so the per-IP rate limits don't trip by accident. */
export function nextClientAddress(prefix = "10.9.0"): string {
	clientAddress = (clientAddress + 1) % 250;
	return `${prefix}.${clientAddress + 1}`;
}

/** POSTs JSON to `/api/auth<path>` with the jar's cookies, and keeps what comes back. */
export async function authPost(
	auth: AuthHandler,
	path: string,
	body: object,
	options: {
		baseURL: string;
		jar?: CookieJar;
		from?: string;
		headers?: Record<string, string>;
		basePath?: string;
	},
): Promise<Response> {
	const response = await auth.handler(
		new Request(`${options.baseURL}${options.basePath ?? "/api/auth"}${path}`, {
			method: "POST",
			headers: {
				"content-type": "application/json",
				origin: options.baseURL,
				...(options.jar ? { cookie: options.jar.header() } : {}),
				"x-forwarded-for": options.from ?? nextClientAddress(),
				...options.headers,
			},
			body: JSON.stringify(body),
		}),
	);
	options.jar?.take(response);
	return response;
}

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** RFC 6238 TOTP (SHA-1, 6 digits, 30 s), as an authenticator app computes it. */
export function totp(base32: string, at = Date.now()): string {
	let bits = "";
	for (const ch of base32.replace(/=+$/, "").toUpperCase()) {
		bits += BASE32.indexOf(ch).toString(2).padStart(5, "0");
	}
	const key = Buffer.from(bits.match(/.{8}/g)?.map((b) => Number.parseInt(b, 2)) ?? []);
	const counter = Buffer.alloc(8);
	counter.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
	const mac = createHmac("sha1", key).update(counter).digest();
	const offset = (mac.at(-1) ?? 0) & 0xf;
	const code = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
	return code.toString().padStart(6, "0");
}

/** The base32 secret in a `otpauth://` setup link. */
export function secretOfTotpUri(uri: string): string {
	return new URL(uri).searchParams.get("secret") ?? "";
}

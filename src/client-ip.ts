/**
 * `@kornorg/auth/client-ip`: whose rate limit a request counts against. An address header is
 * only as good as whoever set it, so:
 *
 *  - The CDN or edge proxy in front of the app proves itself with `x-origin-verify`
 *    (`./origin-verify`) and names the visitor in `x-viewer-ip`. It must replace whatever the
 *    visitor sent under both names.
 *  - Without that proof, sign-in believes nothing: those requests share one limit, unless
 *    `trustConnectingAddress` says the last `x-forwarded-for` entry can be believed.
 *  - A form limit shared by everyone would let one visitor close the form, so without the
 *    proof `formAddress` counts by the last `x-forwarded-for` entry.
 *
 * Addresses are written as better-auth writes them: IPv6 by its /64.
 */
import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { getIP } from "better-auth/api";
import { originVerifyValue } from "./origin-verify";

const DEFAULT_HEADER = "x-client-ip";
/** Headers this module reads: none of them can also be the one it writes. */
const READ_HEADERS = ["x-forwarded-for", "x-viewer-ip", "x-origin-verify"];

export type ClientIpOptions = {
	/**
	 * The app's auth secret, which keys the proof. While it is undefined or empty, no request
	 * counts as proven.
	 */
	secret: string | undefined;
	/** What the proof is the HMAC of. The infrastructure must use the same string. */
	label: string;
	/**
	 * The one header better-auth is told to read (`advanced.ipAddress.ipAddressHeaders`).
	 * Only `withClientIp` sets it. Default `x-client-ip`.
	 */
	header?: string;
	/**
	 * Without the proof, let `clientIp` (and so sign-in) believe the last `x-forwarded-for`
	 * entry. Default false. Sound only when what is directly in front of the app appends the
	 * connecting address itself, as API Gateway does: otherwise the caller writes that entry,
	 * and gets a new limit with every new value. `trustConnectingAddress: !isProduction` is
	 * for local development and tests, which have no CDN.
	 */
	trustConnectingAddress?: boolean;
	/**
	 * Let `formAddress` use a last `x-forwarded-for` entry that is not an IP address as it is,
	 * a limit of its own, instead of `"unknown"`. Default false. For end-to-end tests that
	 * send one made-up value per run. Same condition as `trustConnectingAddress`.
	 */
	keepUnparsedFormAddress?: boolean;
};

export type ClientIp = {
	/** The header `withClientIp` sets. */
	header: string;
	/** The visitor's address for sign-in, or null when nothing trustworthy says. */
	clientIp: (headers: Headers) => string | null;
	/** The address a form limit counts against: `"unknown"` when there is none. */
	formAddress: (headers: Headers) => string;
	/**
	 * The request with `header` set to `clientIp`, or removed: never the caller's value.
	 * Takes the Proxy that Next.js hands a route. Reads the body of the request given.
	 */
	withClientIp: (request: Request) => Promise<Request>;
	/** The value the CDN must send in `x-origin-verify`. Throws while there is no secret. */
	originVerifyValue: () => string;
};

export function createClientIp(options: ClientIpOptions): ClientIp {
	const {
		secret,
		label,
		header = DEFAULT_HEADER,
		trustConnectingAddress = false,
		keepUnparsedFormAddress = false,
	} = options;
	if (!label) throw new Error("createClientIp: `label` is required.");
	if (!header || READ_HEADERS.includes(header.toLowerCase())) {
		throw new Error(`createClientIp: \`header\` can't be "${header}".`);
	}
	const expected = secret ? Buffer.from(originVerifyValue(secret, label)) : null;

	/** One address, with or without a port. */
	function normalize(value: string | null | undefined): string | null {
		const raw = value?.trim() ?? "";
		const withPort = /^\[([^\]]+)\](?::\d+)?$/.exec(raw) ?? /^([\d.]+):\d+$/.exec(raw);
		const address = withPort?.[1] ?? raw;
		if (!isIP(address)) return null;
		return getIP(new Headers({ [header]: address }), {
			advanced: { ipAddress: { ipAddressHeaders: [header] } },
		});
	}

	/** The visitor's address as the CDN named it, or null without its proof. */
	function viewerAddress(headers: Headers): string | null {
		if (!expected) return null;
		const presented = Buffer.from(headers.get("x-origin-verify") ?? "");
		if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) return null;
		return normalize(headers.get("x-viewer-ip"));
	}

	function lastForwarded(headers: Headers): string | null {
		return headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || null;
	}

	function clientIp(headers: Headers): string | null {
		const viewer = viewerAddress(headers);
		if (viewer || !trustConnectingAddress) return viewer;
		return normalize(lastForwarded(headers));
	}

	return {
		header,
		clientIp,
		formAddress(headers) {
			const viewer = viewerAddress(headers);
			if (viewer) return viewer;
			const forwarded = lastForwarded(headers);
			const unparsed = keepUnparsedFormAddress ? forwarded : null;
			return normalize(forwarded) ?? unparsed ?? "unknown";
		},
		// Built from its parts: `new Request(request)` throws on the Proxy Next.js passes.
		async withClientIp(request) {
			const headers = new Headers(request.headers);
			const ip = clientIp(headers);
			if (ip) headers.set(header, ip);
			else headers.delete(header);
			const { method, signal, url } = request;
			const body = method === "GET" || method === "HEAD" ? undefined : await request.arrayBuffer();
			return new Request(url, { method, headers, body, signal });
		},
		originVerifyValue: () => originVerifyValue(secret ?? "", label),
	};
}

import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createClientIp } from "./client-ip";
import { createAuth } from "./create-auth";
import { originVerifyValue } from "./origin-verify";
import { createTestDb } from "./test-fixtures/db";

const SECRET = "test-secret-test-secret-test-secret-1234";
const LABEL = "example-app:cloudfront-origin-verify";
const EDGE = "130.176.1.20";
const VERIFY = originVerifyValue(SECRET, LABEL);

const options = { secret: SECRET, label: LABEL };
/** The default: nothing is believed without the proof. */
const strict = createClientIp(options);
/** For an app behind something that appends the connecting address itself. */
const trusting = createClientIp({ ...options, trustConnectingAddress: true });

/** The headers as the function gets them: the proxy chain, then what the CDN set. */
const throughCdn = (viewer: string, sent: Record<string, string> = {}) => ({
	...sent,
	"x-forwarded-for": `${sent["x-forwarded-for"] ? `${sent["x-forwarded-for"]}, ` : ""}${viewer}, ${EDGE}`,
	"x-viewer-ip": viewer,
	"x-origin-verify": VERIFY,
});
const signIn = (headers: Record<string, string>, from = strict) =>
	from.clientIp(new Headers(headers));
const form = (headers: Record<string, string>, from = strict) =>
	from.formAddress(new Headers(headers));

const forged = {
	"x-viewer-ip": "198.51.100.2",
	"x-origin-verify": "forged",
	"x-client-ip": "198.51.100.3",
	"cloudfront-viewer-address": "198.51.100.4:443",
	"cf-connecting-ip": "198.51.100.5",
	"x-real-ip": "198.51.100.6",
};

describe("originVerifyValue", () => {
	it("is the hex HMAC-SHA256 of the label, keyed by the secret", () => {
		// `printf %s label | openssl dgst -sha256 -hmac key`
		expect(originVerifyValue("key", "label")).toBe(
			"7d622da3d739d87c40a249abe261d16fbf39bee0e73367f41924f896e0c917f3",
		);
		expect(strict.originVerifyValue()).toBe(VERIFY);
		expect(VERIFY).not.toContain(SECRET);
		expect(originVerifyValue(SECRET, `${LABEL} `)).not.toBe(VERIFY);
	});

	it("refuses to work one out without a secret or a label", () => {
		expect(() => originVerifyValue("", LABEL)).toThrow("secret");
		expect(() => originVerifyValue(SECRET, "")).toThrow("label");
		expect(() => createClientIp({ secret: undefined, label: LABEL }).originVerifyValue()).toThrow(
			"secret",
		);
		expect(() => createClientIp({ secret: SECRET, label: "" })).toThrow("label");
	});
});

describe("the visitor's address", () => {
	it("is the one the CDN named, not its edge or anything the visitor forwarded", () => {
		const headers = throughCdn("203.0.113.7", { "x-forwarded-for": "198.51.100.1" });
		for (const from of [strict, trusting]) {
			expect(signIn(headers, from)).toBe("203.0.113.7");
			expect(form(headers, from)).toBe("203.0.113.7");
		}
	});

	it("is not taken from a caller without the proof", () => {
		expect(signIn({ ...forged, "x-forwarded-for": "198.51.100.1" })).toBeNull();
		expect(signIn(forged, trusting)).toBeNull();
		expect(form(forged)).toBe("unknown");
	});

	it.each([
		["wrong, of the same length", "0".repeat(VERIFY.length)],
		["wrong, one character off", `${VERIFY.slice(0, -1)}${VERIFY.endsWith("0") ? "1" : "0"}`],
		["too short", VERIFY.slice(0, -1)],
		["too long", `${VERIFY}0`],
		["empty", ""],
		["for another label", originVerifyValue(SECRET, "other-app:cloudfront-origin-verify")],
		["for another secret", originVerifyValue("another-secret", LABEL)],
		["sent twice", `${VERIFY}, ${VERIFY}`],
	])("does not believe a proof that is %s", (_, proof) => {
		const headers = { "x-viewer-ip": "198.51.100.2", "x-origin-verify": proof };
		expect(signIn(headers)).toBeNull();
		expect(form(headers)).toBe("unknown");
	});

	it.each([undefined, ""])("never counts as proven while the secret is %j", (secret) => {
		const unkeyed = createClientIp({ secret, label: LABEL });
		for (const proof of ["", "undefined", VERIFY]) {
			const headers = { "x-viewer-ip": "198.51.100.2", "x-origin-verify": proof };
			expect(signIn(headers, unkeyed)).toBeNull();
			expect(form(headers, unkeyed)).toBe("unknown");
		}
	});

	it("is the last forwarded entry without the proof, only when that is trusted", () => {
		const headers = { ...forged, "x-forwarded-for": "198.51.100.1, 10.0.0.1, 203.0.113.8" };
		expect(signIn(headers)).toBeNull();
		expect(signIn(headers, trusting)).toBe("203.0.113.8");
		expect(signIn({}, trusting)).toBeNull();
	});

	it("falls back past a proven request that names no address only when trusted", () => {
		const headers = { ...throughCdn("203.0.113.7"), "x-viewer-ip": "nonsense" };
		expect(signIn(headers)).toBeNull();
		expect(signIn(headers, trusting)).toBe(EDGE);
		expect(form(headers)).toBe(EDGE);
	});

	it.each([
		["203.0.113.7:51234", "203.0.113.7"],
		["  203.0.113.7  ", "203.0.113.7"],
		["[2001:db8:1:2::1]", "2001:0db8:0001:0002:0000:0000:0000:0000"],
		["[2001:db8:1:2::1]:443", "2001:0db8:0001:0002:0000:0000:0000:0000"],
	])("reads %j", (written, address) => {
		expect(signIn(throughCdn(written))).toBe(address);
		expect(signIn({ "x-forwarded-for": written }, trusting)).toBe(address);
		expect(form({ "x-forwarded-for": written })).toBe(address);
	});

	it.each([
		"e2e-run-1",
		"999.1.1.1",
		"203.0.113.7:port",
		"[203.0.113.7",
		"203.0.113.7 198.51.100.1",
		",",
		"",
	])("reads no address from %j", (garbage) => {
		expect(signIn({ "x-viewer-ip": garbage, "x-origin-verify": VERIFY })).toBeNull();
		expect(signIn({ "x-forwarded-for": garbage }, trusting)).toBeNull();
		expect(form({ "x-forwarded-for": garbage })).toBe("unknown");
	});

	it("counts an IPv6 address by its /64", () => {
		const home = signIn(throughCdn("2001:db8:1:2::1"));
		expect(home).toBe("2001:0db8:0001:0002:0000:0000:0000:0000");
		expect(signIn(throughCdn("2001:DB8:1:2:ffff:ffff:ffff:ffff"))).toBe(home);
		expect(signIn(throughCdn("2001:db8:1:3::1"))).not.toBe(home);
		expect(form({ "x-forwarded-for": "2001:db8:1:2::9" })).toBe(home);
	});
});

describe("formAddress", () => {
	it("keeps limits apart by the last forwarded entry without the proof", () => {
		expect(form({ "x-forwarded-for": "203.0.113.7" })).toBe("203.0.113.7");
		expect(form({ ...forged, "x-forwarded-for": "198.51.100.1, 203.0.113.8" })).toBe("203.0.113.8");
		expect(form({})).toBe("unknown");
	});

	it("keeps a value that is no address as its own limit only when asked to", () => {
		const keeping = createClientIp({ ...options, keepUnparsedFormAddress: true });
		expect(form({ "x-forwarded-for": "198.51.100.1, e2e-run-1 " }, keeping)).toBe("e2e-run-1");
		expect(form({ "x-forwarded-for": "198.51.100.1, " }, keeping)).toBe("unknown");
		expect(signIn({ "x-forwarded-for": "e2e-run-1" }, keeping)).toBeNull();
		expect(form({ "x-forwarded-for": "e2e-run-1" })).toBe("unknown");
	});
});

/** Next.js hands a route handler a Proxy of the request, not the request. */
const asNextDoes = <T extends Request>(request: T) =>
	new Proxy(request, {
		get(target, key) {
			const value = Reflect.get(target, key, target);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});

describe("withClientIp", () => {
	const url = "https://app.example.com/api/auth/sign-in/email?x=1";

	it.each([
		["x-client-ip", strict],
		["x-example-client-ip", createClientIp({ ...options, header: "x-example-client-ip" })],
	])("sets %s itself, and removes the caller's when there is no proof", async (header, from) => {
		expect(from.header).toBe(header);
		const sent = { [header]: "1.2.3.4" };
		const proven = await from.withClientIp(
			new Request(url, { headers: throughCdn("203.0.113.7", sent) }),
		);
		expect(proven.headers.get(header)).toBe("203.0.113.7");
		const unproven = await from.withClientIp(new Request(url, { headers: sent }));
		expect(unproven.headers.get(header)).toBeNull();
	});

	it("keeps the method, URL, headers, body and signal of the Proxy Next.js passes", async () => {
		const abort = new AbortController();
		const out = await strict.withClientIp(
			asNextDoes(
				new NextRequest(url, {
					method: "PUT",
					body: JSON.stringify({ email: "a@example.com" }),
					headers: { "content-type": "application/json", ...throughCdn("203.0.113.7") },
					signal: abort.signal,
				}),
			),
		);
		expect(out.method).toBe("PUT");
		expect(out.url).toBe(url);
		expect(out.headers.get("content-type")).toBe("application/json");
		expect(out.headers.get("x-client-ip")).toBe("203.0.113.7");
		expect(await out.json()).toEqual({ email: "a@example.com" });
		abort.abort();
		expect(out.signal.aborted).toBe(true);
	});

	it.each(["GET", "HEAD"])("passes a %s with no body", async (method) => {
		const out = await strict.withClientIp(asNextDoes(new NextRequest(url, { method })));
		expect(out.method).toBe(method);
		expect(out.body).toBeNull();
	});

	it("refuses a header name it reads", () => {
		for (const header of ["", "x-forwarded-for", "X-Viewer-IP", "x-origin-verify"]) {
			expect(() => createClientIp({ ...options, header })).toThrow("header");
		}
	});
});

describe("better-auth's sign-in limit, as a deployed build", () => {
	const BASE = "http://localhost:3000";
	let auth: ReturnType<typeof createAuth>;

	beforeAll(async () => {
		// better-auth reads these itself, and would otherwise fall back to 127.0.0.1.
		vi.stubEnv("NODE_ENV", "production");
		vi.stubEnv("TEST", "");
		auth = createAuth({
			db: await createTestDb(),
			secret: SECRET,
			baseURL: BASE,
			legalVersion: "2026-01-01",
			nextCookies: false,
			sendEmail: async () => {},
			advanced: { ipAddress: { ipAddressHeaders: [strict.header] } },
			rateLimit: { rules: { "/sign-in/email": { window: 60, max: 3 } } },
		});
		// A slow machine can't put more than the window between two attempts.
		vi.useFakeTimers({ toFake: ["Date"] });
	});
	afterAll(() => {
		vi.useRealTimers();
		vi.unstubAllEnvs();
	});

	const attempt = async (headers: Record<string, string>) => {
		const request = new Request(`${BASE}/api/auth/sign-in/email`, {
			method: "POST",
			headers: { ...headers, "content-type": "application/json", origin: BASE },
			body: JSON.stringify({ email: "nobody@example.com", password: "wrong password 12345" }),
		});
		return (await auth.handler(await strict.withClientIp(asNextDoes(request)))).status;
	};

	it("is each visitor's own", async () => {
		for (let i = 0; i < 3; i++) expect(await attempt(throughCdn("192.0.2.1"))).toBe(401);
		expect(await attempt(throughCdn("192.0.2.1"))).toBe(429);
		expect(await attempt(throughCdn("192.0.2.2"))).toBe(401);
	});

	it("is not escaped by a new header each time", async () => {
		const statuses: number[] = [];
		for (let i = 1; i <= 4; i++) {
			statuses.push(
				await attempt({
					"x-forwarded-for": `10.0.0.${i}`,
					"x-viewer-ip": `10.0.1.${i}`,
					"x-origin-verify": "forged",
					"x-client-ip": `10.0.2.${i}`,
				}),
			);
		}
		expect(statuses).toEqual([401, 401, 401, 429]);
	});
});

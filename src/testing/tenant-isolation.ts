/**
 * Cross-account isolation for an app's own suite (ADR-0031). Scoping is a hand-written
 * `WHERE user_id = ?` in every query, with no row-level security behind it, so this is the
 * systematic check. The app's test file discovers every route handler under src/app and
 * every server action, and calls each one as the ATTACKER with the VICTIM's ids where an id
 * fits (its specs file says how). For each call the suite asserts that
 *   1. none of the victim's rows changed, and no new row names the victim, and
 *   2. the answer contains none of the victim's ids or email.
 * A `check` returns what the call answered; one that returns nothing fails, unless its spec
 * says in `noOutput` why there is no answer to read.
 * A new route or action without an entry in the specs fails the suite until someone decides
 * how to exercise it, or writes down why it is public.
 *
 * The app keeps its `vi.mock()` calls (database, env, session, third parties) in its own test
 * file, because Vitest hoists them per file; this module brings the discovery, the snapshot
 * and the assertions.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { PgTable } from "drizzle-orm/pg-core";
import { beforeAll, describe, expect, it } from "vitest";
import { tableName } from "../account-purge";

export type IsolationAccount = {
	id: string;
	email: string;
	/** Other values that name this account's rows (a Stripe customer id, say). */
	marks?: string[];
	/** Values the app's seeders made for it (a CLI token), used by specs and by the leak check. */
	extra: Record<string, string>;
};

export type CallInit = {
	/** How the attacker calls: its browser session, or a bearer token (`extra.bearer`). */
	auth?: "session" | "bearer";
	body?: unknown;
	params?: Record<string, string>;
};

export type IsolationHarness = {
	// biome-ignore lint/suspicious/noExplicitAny: any Drizzle Postgres database.
	db: { select: () => { from: (table: PgTable) => Promise<unknown[]> } } | any;
	victim: IsolationAccount;
	attacker: IsolationAccount;
};

export type IsolationSpec<H> =
	| { public: string }
	| {
			/** Calls the entry point as the attacker and returns what it answered. */
			check: (h: H) => Promise<unknown>;
			/** Why this call answers nothing, so `check` returns `undefined`. */
			noOutput?: string;
	  };

export const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;

function walk(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		return statSync(path).isDirectory() ? walk(path) : [path];
	});
}

/** `"use server"` opening a function body or standing alone on a line. */
const SERVER_DIRECTIVE = /(?:\{|^)\s*(["'])use server\1\s*(?:;|$)/m;

/** The names a module exports through `export { a, b as c }` lists. */
function listedExports(source: string): string[] {
	return [...source.matchAll(/export\s*\{([^}]*)\}/g)].flatMap((m) =>
		(m[1] ?? "")
			.split(",")
			.map((part) => part.trim())
			.filter((part) => part && !part.startsWith("type "))
			.map((part) => part.split(/\s+as\s+/).at(-1) ?? part),
	);
}

/** `export * from` hides names from discovery, so it must not pass unnoticed. */
function refuseStarExports(file: string, source: string): void {
	if (/^\s*export\s+\*\s+from\b/m.test(source)) {
		throw new Error(
			`${file}: name each export instead of \`export * from\`, so it can be checked.`,
		);
	}
}

/** Drops the comments a file may open with, so a directive after them is still first. */
function withoutLeadingComments(source: string): string {
	return source.replace(/^(?:\s+|\/\/[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/, "");
}

/** "METHOD /path" for every exported handler of every route.ts under `appDir`, route groups dropped. */
export function discoverRoutes(appDir: string): Map<string, string> {
	const found = new Map<string, string>();
	for (const file of walk(appDir).filter((f) => /[/\\]route\.tsx?$/.test(f))) {
		const segments = relative(appDir, file).split(sep).slice(0, -1);
		const path = `/${segments.filter((s) => !/^\(.*\)$/.test(s)).join("/")}`;
		const source = readFileSync(file, "utf8");
		refuseStarExports(file, source);
		const listed = listedExports(source);
		// `export const GET =`, `export async function GET`, `export const { GET, POST } =`, or
		// `export { handler as GET }`.
		const destructured = [...source.matchAll(/export\s+const\s*\{([^}]*)\}\s*=/g)].flatMap((m) =>
			(m[1] ?? "").split(",").map((name) => name.trim()),
		);
		for (const method of HTTP_METHODS) {
			const exported =
				destructured.includes(method) ||
				listed.includes(method) ||
				new RegExp(String.raw`export\s+(?:const|(?:async\s+)?function)\s+${method}\b`).test(source);
			if (exported) found.set(`${method} ${path}`, file);
		}
	}
	return found;
}

/**
 * "file#name" (file relative to `root`) for every export of every "use server" module under
 * `srcDir`. Throws on a `"use server"` inside a file, which no test could call.
 */
export function discoverActions(srcDir: string, root: string): Map<string, string> {
	const found = new Map<string, string>();
	const files = walk(srcDir).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f));
	for (const file of files) {
		const source = readFileSync(file, "utf8");
		if (!/^["']use server["'];?/.test(withoutLeadingComments(source))) {
			if (SERVER_DIRECTIVE.test(source)) {
				throw new Error(
					`${file}: move the inline "use server" function into a module that starts with "use server", so it can be checked.`,
				);
			}
			continue;
		}
		refuseStarExports(file, source);
		const declared = [...source.matchAll(/export\s+(?:const|(?:async\s+)?function)\s+(\w+)/g)].map(
			(m) => m[1] ?? "",
		);
		for (const name of [...declared, ...listedExports(source)]) {
			found.set(`${relative(root, file).split(sep).join("/")}#${name}`, file);
		}
	}
	return found;
}

function marksOf(who: IsolationAccount): string[] {
	return [who.id, who.email, ...(who.marks ?? [])].filter(Boolean).map((m) => m.toLowerCase());
}

/** Every row, in every table, that names the account: what must not change. */
export async function rowsNaming(
	db: IsolationHarness["db"],
	tables: PgTable[],
	who: IsolationAccount,
): Promise<Record<string, string[]>> {
	const marks = marksOf(who);
	const out: Record<string, string[]> = {};
	for (const table of tables) {
		const rows = (await db.select().from(table)) as unknown[];
		out[tableName(table)] = rows
			.map((row) => JSON.stringify(row))
			.filter((text) => marks.some((m) => text.toLowerCase().includes(m)))
			.sort();
	}
	return out;
}

/** The account's ids, email, marks and seeded values that appear in `output`. */
export function leaks(output: unknown, who: IsolationAccount): string[] {
	const text = (typeof output === "string" ? output : JSON.stringify(output ?? null)).toLowerCase();
	return [who.id, who.email, ...(who.marks ?? []), ...Object.values(who.extra)].filter(
		(m) => m && text.includes(m.toLowerCase()),
	);
}

/** A `Response` serialises to `{}`, so its body is read; anything else is returned as is. */
async function readable(output: unknown): Promise<unknown> {
	if (!(output instanceof Response)) return output;
	if (output.bodyUsed) {
		throw new Error("`check` returned a Response it had already read: return what it read.");
	}
	return { headers: [...output.headers], body: await output.text() };
}

/**
 * Calls an exported route handler from its file, as the request `init` describes. The bearer
 * comes from `attacker.extra.bearer`.
 */
export async function callRoute(
	routes: Map<string, string>,
	key: string,
	init: CallInit,
	options: { baseURL: string; bearer?: string },
): Promise<Response> {
	const [method, path] = key.split(" ") as [string, string];
	const file = routes.get(key);
	if (!file) throw new Error(`no route ${key}`);
	const mod = (await import(file)) as Record<
		string,
		(r: Request, c: { params: Promise<Record<string, string>> }) => Promise<Response>
	>;
	const headers = new Headers({ "content-type": "application/json", origin: options.baseURL });
	if (init.auth === "bearer" && options.bearer) {
		headers.set("authorization", `Bearer ${options.bearer}`);
	}
	const handler = mod[method];
	if (!handler) throw new Error(`no ${method} export in ${file}`);
	return handler(
		new Request(`${options.baseURL}${path}`, {
			method,
			headers,
			body: init.body === undefined ? undefined : JSON.stringify(init.body),
		}),
		{ params: Promise.resolve(init.params ?? {}) },
	);
}

/** Calls a server action from its file. */
export async function callAction(
	actions: Map<string, string>,
	key: string,
	input: unknown,
): Promise<{ data?: unknown; serverError?: unknown }> {
	const [, name] = key.split("#") as [string, string];
	const file = actions.get(key);
	if (!file) throw new Error(`no action ${key}`);
	const mod = (await import(file)) as Record<string, (input: unknown) => Promise<unknown>>;
	const fn = mod[name];
	if (!fn) throw new Error(`no export ${name} in ${file}`);
	return (await fn(input)) as { data?: unknown; serverError?: unknown };
}

export type TenantIsolationSuiteOptions<H extends IsolationHarness> = {
	routes: Map<string, string>;
	actions: Map<string, string>;
	routeSpecs: Record<string, IsolationSpec<H>>;
	actionSpecs: Record<string, IsolationSpec<H>>;
	/** Every table to snapshot: `allTables(schema)` of the app's whole schema. */
	tables: PgTable[];
	/** Seeds the victim and the attacker, signs in as the attacker, returns the harness. */
	setup: () => Promise<H>;
	/** Entry points discovery must find, so a broken discovery can't pass by finding nothing. */
	expectRoutes?: string[];
	expectActions?: string[];
	/** For `setup`. Default 60 s. */
	setupTimeoutMs?: number;
};

/** Registers the coverage checks and one isolation test per non-public entry point. */
export function defineTenantIsolationSuite<H extends IsolationHarness>(
	options: TenantIsolationSuiteOptions<H>,
): void {
	const { routes, actions, routeSpecs, actionSpecs } = options;

	describe("every entry point has a tenant-isolation spec", () => {
		it("every route handler has a spec, and every spec names a route that exists", () => {
			expect([...routes.keys()].filter((k) => !(k in routeSpecs))).toEqual([]);
			expect(Object.keys(routeSpecs).filter((k) => !routes.has(k))).toEqual([]);
		});

		it("every server action has a spec, and every spec names an action that exists", () => {
			expect([...actions.keys()].filter((k) => !(k in actionSpecs))).toEqual([]);
			expect(Object.keys(actionSpecs).filter((k) => !actions.has(k))).toEqual([]);
		});

		it("every public entry point says why, and every one with no output does too", () => {
			for (const spec of [...Object.values(routeSpecs), ...Object.values(actionSpecs)]) {
				if ("public" in spec) expect(spec.public.length).toBeGreaterThan(20);
				else if (spec.noOutput !== undefined) expect(spec.noOutput.length).toBeGreaterThan(20);
			}
		});

		it("finds the routes and actions it should (the discovery itself works)", () => {
			for (const key of options.expectRoutes ?? []) expect(routes.has(key), key).toBe(true);
			for (const key of options.expectActions ?? []) expect(actions.has(key), key).toBe(true);
		});

		it("has tables to compare (with none, a changed row would pass)", () => {
			expect(options.tables.length).toBeGreaterThan(0);
		});
	});

	describe("one account can't reach another's data (ADR-0031)", () => {
		let harness: H;
		beforeAll(async () => {
			harness = await options.setup();
		}, options.setupTimeoutMs ?? 60_000);

		const entries: [string, IsolationSpec<H>][] = [
			...Object.entries(routeSpecs),
			...Object.entries(actionSpecs),
		];
		for (const [key, spec] of entries) {
			if ("public" in spec) continue;
			it(key, async () => {
				const before = await rowsNaming(harness.db, options.tables, harness.victim);
				const output = await readable(await spec.check(harness));
				expect(
					await rowsNaming(harness.db, options.tables, harness.victim),
					"the victim's rows changed",
				).toEqual(before);
				expect(leaks(output, harness.victim), "the answer named the victim").toEqual([]);
				if (spec.noOutput === undefined) {
					expect(
						output,
						"`check` returned nothing, so no answer was compared: return it, or say why in `noOutput`",
					).not.toBe(undefined);
				}
			});
		}
	});
}

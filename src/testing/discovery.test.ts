import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { discoverActions, discoverRoutes } from "./tenant-isolation";

let root = "";
const put = (path: string, source: string) => {
	mkdirSync(dirname(join(root, path)), { recursive: true });
	writeFileSync(join(root, path), source);
};
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "discovery-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("discovery", () => {
	it("finds route handlers in an export list", () => {
		put("app/api/x/route.ts", "const h = () => {};\nexport { h as GET, h as POST };\n");
		const found = [...discoverRoutes(join(root, "app")).keys()].sort();
		expect(found).toEqual(["GET /api/x", "POST /api/x"]);
	});

	it("finds actions when a comment comes before the directive", () => {
		put("lib/a.ts", '// Notes.\n"use server";\nasync function save() {}\nexport { save };\n');
		expect([...discoverActions(join(root, "lib"), root).keys()]).toEqual(["lib/a.ts#save"]);
	});

	it("refuses a server action declared inside a file", () => {
		const broken = join(import.meta.dirname, "..", "test-fixtures", "broken", "inline-action");
		expect(() => discoverActions(broken, broken)).toThrow('inline "use server"');
		put("lib/one-line.ts", "export const f = async () => { 'use server'; };\n");
		expect(() => discoverActions(join(root, "lib"), root)).toThrow('inline "use server"');
	});

	it("ignores the words in a comment or a string", () => {
		put("lib/b.ts", '// "use server" goes first.\nexport const hint = "use server";\n');
		expect(discoverActions(join(root, "lib"), root).size).toBe(0);
	});

	it("refuses export *, which hides names", () => {
		put("app/api/y/route.ts", 'export * from "../x/route";\n');
		expect(() => discoverRoutes(join(root, "app"))).toThrow("export *");
	});
});

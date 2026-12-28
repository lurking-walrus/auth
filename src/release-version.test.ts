import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

/** The check version-guard.yml runs on a PR that changes the version. */
const SCRIPT = join(import.meta.dirname, "..", ".github", "scripts", "version-order.mjs");
const dir = mkdtempSync(join(tmpdir(), "version-order-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function accepts(candidate: string, published: string | string[]): boolean {
	const file = join(dir, "published.json");
	writeFileSync(file, JSON.stringify(published));
	return spawnSync(process.execPath, [SCRIPT, candidate, file]).status === 0;
}

describe("the version guard's order check", () => {
	it.each([
		["0.2.1", ["0.1.0", "0.2.0"]],
		["0.10.0", ["0.9.0"]],
		["1.0.0", ["1.0.0-rc.1"]],
		["1.0.0-rc.10", ["1.0.0-rc.9"]],
		["1.0.0-beta", ["1.0.0-alpha.1", "1.0.0-2"]],
		["1.0.0-alpha.1", ["1.0.0-alpha"]],
		["0.1.0", []],
	])("accepts %s over %j", (candidate, published) => {
		expect(accepts(candidate, published)).toBe(true);
	});

	it.each([
		["0.2.0", ["0.1.0", "0.2.0"]],
		["0.1.2", ["0.2.0", "0.1.1"]],
		["0.9.0", ["0.10.0"]],
		["1.0.0-rc.1", ["1.0.0"]],
		["1.0.0-rc.9", ["1.0.0-rc.10"]],
		["0.2.1", ["0.3.0-beta.1", "0.2.0"]],
		["1.0.0+build.2", ["1.0.0+build.1"]],
		["0.2", ["0.1.0"]],
	])("refuses %s over %j", (candidate, published) => {
		expect(accepts(candidate, published)).toBe(false);
	});

	it("reads the bare string npm prints for a single version", () => {
		expect(accepts("0.1.0", "0.1.0")).toBe(false);
		expect(accepts("0.1.1", "0.1.0")).toBe(true);
	});
});

import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

/** The publish job's own check, run as written in release.yml, against a stand-in registry. */
describe("the release's order check", () => {
	const workflow = readFileSync(
		join(import.meta.dirname, "..", ".github", "workflows", "release.yml"),
		"utf8",
	);
	const step = workflow
		.split("- name: Refuse a version that is not higher than every published one")[1]
		?.split("run: |\n")[1]
		?.split("\n      - name:")[0]
		?.replace(/^ {10}/gm, "");
	const globalRoot = execFileSync("npm", ["root", "--global"], { encoding: "utf8" }).trim();
	writeFileSync(
		join(dir, "npm"),
		`#!/bin/sh\n[ "$1" = root ] && echo '${globalRoot}' && exit\n[ -n "$PUBLISHED" ] && echo "$PUBLISHED" && exit\nexit 1\n`,
	);
	chmodSync(join(dir, "npm"), 0o755);

	function publishes(candidate: string, published: string | string[] | null): boolean {
		return (
			spawnSync("bash", ["-c", step as string], {
				cwd: dir,
				env: {
					...process.env,
					PATH: `${dir}:${process.env.PATH}`,
					NAME: "example",
					VERSION: candidate,
					PUBLISHED: published === null ? "" : JSON.stringify(published),
				},
			}).status === 0
		);
	}

	it.each([
		["0.9.2", ["0.9.0", "0.9.1"], true],
		["0.10.0", ["0.9.1"], true],
		["1.0.0", ["1.0.0-rc.1"], true],
		["1.0.0-rc.10", ["1.0.0-rc.9"], true],
		["0.9.1", ["0.9.0", "0.9.1"], false],
		["0.8.3", ["0.8.2", "0.9.1"], false],
		["1.0.0-rc.1", ["1.0.0"], false],
		["1.0.0-rc.9", ["1.0.0-rc.10"], false],
		["0.2.0", "0.1.0", true],
		["0.1.0", "0.1.0", false],
	])("for %s over %j publishes: %s", (candidate, published, expected) => {
		expect(publishes(candidate, published)).toBe(expected);
	});

	it("does not publish when npm can't be asked", () => {
		expect(publishes("9.9.9", null)).toBe(false);
	});
});

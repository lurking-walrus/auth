import { execFileSync, spawnSync } from "node:child_process";
import {
	appendFileSync,
	chmodSync,
	copyFileSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const WORKFLOW = join(import.meta.dirname, "..", ".github", "workflows", "release.yml");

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
	const workflow = readFileSync(WORKFLOW, "utf8");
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

	function run(candidate: string, published: string | string[] | null) {
		writeFileSync(join(dir, "output"), "");
		const { status } = spawnSync("bash", ["-c", step as string], {
			cwd: dir,
			env: {
				...process.env,
				PATH: `${dir}:${process.env.PATH}`,
				NAME: "example",
				VERSION: candidate,
				PUBLISHED: published === null ? "" : JSON.stringify(published),
				GITHUB_OUTPUT: join(dir, "output"),
			},
		});
		return { status, skipped: readFileSync(join(dir, "output"), "utf8").includes("skip=true") };
	}

	function publishes(candidate: string, published: string | string[] | null): boolean {
		const { status, skipped } = run(candidate, published);
		return status === 0 && !skipped;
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

	it("succeeds without publishing when the version is already on npm", () => {
		expect(run("0.9.1", ["0.9.1", "0.10.0"])).toEqual({ status: 0, skipped: true });
	});

	it("does not publish when npm can't be asked", () => {
		expect(publishes("9.9.9", null)).toBe(false);
	});
});

/** The build job's pack step and the publish job's checks, run as written. Nothing is published. */
describe("the release's packed file", () => {
	const workflow = readFileSync(WORKFLOW, "utf8");
	const script = (name: string) =>
		workflow
			.split(`- name: ${name}\n`)[1]
			?.split("run: |\n")[1]
			?.split(/\n\n|\n {6}- /)[0]
			?.replace(/^ {10}/gm, "") as string;
	const root = mkdtempSync(join(tmpdir(), "release-pack-"));
	afterAll(() => rmSync(root, { recursive: true, force: true }));
	// The workflow runs on Linux. macOS's sha256sum takes no --strict; shasum does.
	let PATH = process.env.PATH ?? "";
	if (process.platform === "darwin") {
		writeFileSync(join(root, "sha256sum"), '#!/bin/sh\nexec shasum -a 256 "$@"\n', { mode: 0o755 });
		PATH = `${root}:${PATH}`;
	}
	const bash = (step: string, env: Record<string, string>) =>
		spawnSync("bash", ["-c", step], {
			cwd: root,
			// No registry: packing and checking need none.
			env: {
				...process.env,
				PATH,
				npm_config_registry: "http://127.0.0.1:9",
				npm_config_cache: join(root, "cache"),
				npm_config_fetch_retries: "0",
				...env,
			},
		}).status;

	it("accepts the file it packed, and refuses a changed or different one", () => {
		writeFileSync(
			join(root, "package.json"),
			'{ "name": "release-pack-example", "version": "1.2.3" }',
		);
		writeFileSync(join(root, "outputs"), "");
		expect(bash(script("Pack"), { RUNNER_TEMP: root, GITHUB_OUTPUT: join(root, "outputs") })).toBe(
			0,
		);
		const out = Object.fromEntries(
			readFileSync(join(root, "outputs"), "utf8")
				.trim()
				.split("\n")
				.map((line) => line.split("=")),
		);
		copyFileSync(join(root, "pack", out.file), join(root, out.file));
		const check = (changed: Record<string, string> = {}) =>
			bash(script("Check the tarball"), {
				FILE: out.file,
				SHA256: out.sha256,
				EXPECTED: "release-pack-example@1.2.3",
				...changed,
			});
		expect(check()).toBe(0);
		expect(check({ EXPECTED: "release-pack-example@1.2.4" })).not.toBe(0);
		expect(check({ EXPECTED: "another-package@1.2.3" })).not.toBe(0);
		expect(check({ SHA256: "0".repeat(64) })).not.toBe(0);
		appendFileSync(join(root, out.file), "x");
		expect(check()).not.toBe(0);
	}, 60_000);

	it("publishes from the npm-release environment, with no checkout or install", () => {
		const job = workflow.split("\n  publish:\n")[1]?.split("\n  verify:\n")[0] as string;
		expect(job).toContain("\n    environment: npm-release\n");
		expect(job).toMatch(/\n {4}permissions:\n {6}id-token: write[^\n]*\n {4}steps:\n/);
		expect(job).not.toMatch(/actions\/checkout|pnpm|npm (ci|install)/);
	});
});

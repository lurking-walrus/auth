/**
 * Runs the kit against the deliberately broken apps in ../test-fixtures/broken, in a Vitest
 * run of its own, and asserts which checks turn red. A check that stops catching its wiring
 * fails here.
 */
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..");
const VITEST = join(
	dirname(createRequire(import.meta.url).resolve("vitest/package.json")),
	"vitest.mjs",
);

type Report = {
	testResults: {
		assertionResults: { ancestorTitles: string[]; title: string; status: string }[];
	}[];
};

async function runBroken(): Promise<Report> {
	const dir = mkdtempSync(join(tmpdir(), "broken-wirings-"));
	const report = join(dir, "report.json");
	try {
		await new Promise<void>((resolve, reject) => {
			execFile(
				process.execPath,
				[
					VITEST,
					"run",
					"--config",
					"src/test-fixtures/broken/vitest.config.ts",
					"--reporter=json",
					`--outputFile=${report}`,
				],
				{ cwd: ROOT, maxBuffer: 16 * 1024 * 1024 },
				// The run is meant to fail; only a missing report is an error.
				(error) => (existsSync(report) ? resolve() : reject(error ?? new Error("no report"))),
			);
		});
		return JSON.parse(readFileSync(report, "utf8")) as Report;
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

const ORIGIN = "refuses a request from another origin, even with a valid session cookie";
const DELETION = "deleting a seeded account leaves no row that names it";

it("turns red on each broken wiring, and on nothing else", { timeout: 300_000 }, async () => {
	const report = await runBroken();
	const failed = report.testResults
		.flatMap((file) => file.assertionResults)
		.filter((test) => test.status === "failed")
		.map((test) => `${test.ancestorTitles[0]} > ${test.title}`)
		.sort();
	expect(failed).toEqual(
		[
			`csrf-check-off > ${ORIGIN}`,
			`origin-check-off > ${ORIGIN}`,
			`every-origin-trusted > ${ORIGIN}`,
			"loose-app-options > the app's real auth object has the policy it is meant to have",
			`listed-but-never-deleted > ${DELETION}`,
			`nothing-seeded > ${DELETION}`,
			"cli-sign-out-unscoped > refuses another account's token on a signed-in device",
			"cli-logout-ignored > refuses a token after logout",
			"one account can't reach another's data (ADR-0031) > GET /api/silent",
			"one account can't reach another's data (ADR-0031) > GET /api/consumed",
		].sort(),
	);
});

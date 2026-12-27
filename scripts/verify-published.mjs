// Checks a version the way an app gets it: `node scripts/verify-published.mjs <name> <version>`
// installs it from npm into an empty folder, verifies the registry signature and the
// provenance attestation, and loads the entry points that need no framework.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [name, version] = process.argv.slice(2);
if (!name || !version) throw new Error("usage: verify-published.mjs <name> <version>");
const ATTEMPTS = 10;
const WAIT_MS = 30_000;

function verify() {
	const spec = `${name}@${version}`;
	const dir = mkdtempSync(join(tmpdir(), "verify-published-"));
	const run = (command, args) => execFileSync(command, args, { cwd: dir, encoding: "utf8" });
	try {
		// `npm audit signatures` passes when there is no attestation at all, so ask for it first.
		const provenance = run("npm", [
			"view",
			spec,
			"dist.attestations.provenance",
			"--prefer-online",
		]);
		if (!provenance.trim()) throw new Error("npm shows no provenance for it");
		writeFileSync(join(dir, "package.json"), '{ "private": true, "type": "module" }\n');
		const quiet = ["--ignore-scripts", "--no-audit", "--no-fund", "--prefer-online"];
		run("npm", ["install", spec, "--save-exact", ...quiet]);
		run("npm", ["audit", "signatures"]);
		const entries = [name, `${name}/client`, `${name}/schema`];
		writeFileSync(
			join(dir, "load.mjs"),
			entries.map((entry) => `await import(${JSON.stringify(entry)});\n`).join(""),
		);
		run(process.execPath, ["load.mjs"]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

for (let attempt = 1; ; attempt++) {
	try {
		verify();
		console.log(`${name}@${version} installs, verifies and loads.`);
		break;
	} catch (error) {
		console.error(`Attempt ${attempt} of ${ATTEMPTS}: ${error.message}`);
		if (attempt === ATTEMPTS) process.exit(1);
		await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
	}
}

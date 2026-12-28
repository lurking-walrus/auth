// `node version-order.mjs <version> <published.json>` fails unless <version> is higher, in
// semver order (prereleases included), than every version in the file, which holds what
// `npm view <name> versions --json` prints. Used by version-guard.yml; no dependencies, so
// the guard installs nothing.
import { readFileSync } from "node:fs";

const SEMVER =
	/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/;

function parse(version) {
	const match = SEMVER.exec(version);
	if (!match) throw new Error(`"${version}" is not a semver version.`);
	const [, major, minor, patch, pre] = match;
	return { core: [major, minor, patch].map(BigInt), pre: pre ? pre.split(".") : [] };
}

const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** One prerelease identifier against another: numbers by value, and below words. */
function identifier(a, b) {
	const [x, y] = [a, b].map((id) => /^\d+$/.test(id));
	if (x && y) return order(BigInt(a), BigInt(b));
	if (x !== y) return x ? -1 : 1;
	return order(a, b);
}

/** Negative, zero or positive as `a` is lower than, equal to or higher than `b`. */
function compare(a, b) {
	const [x, y] = [parse(a), parse(b)];
	for (let i = 0; i < 3; i++) {
		if (x.core[i] !== y.core[i]) return order(x.core[i], y.core[i]);
	}
	// A release is higher than any of its prereleases.
	if (!x.pre.length || !y.pre.length) return order(y.pre.length > 0, x.pre.length > 0);
	for (let i = 0; i < Math.min(x.pre.length, y.pre.length); i++) {
		const found = identifier(x.pre[i], y.pre[i]);
		if (found) return found;
	}
	return order(x.pre.length, y.pre.length);
}

const [candidate, file] = process.argv.slice(2);
if (!candidate || !file) throw new Error("usage: version-order.mjs <version> <published.json>");
parse(candidate);
// npm prints a bare string when there is only one version.
const published = [JSON.parse(readFileSync(file, "utf8"))].flat();
const highest = published.sort(compare).at(-1);
if (highest !== undefined && compare(candidate, highest) <= 0) {
	console.log(`::error::${candidate} is not higher than ${highest}, the highest version on npm.`);
	process.exit(1);
}
console.log(`${candidate} is higher than ${highest ?? "nothing: npm has no version yet"}.`);

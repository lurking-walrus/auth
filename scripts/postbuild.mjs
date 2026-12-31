// Post-build fixups for the package dist: rename tsdown's .d.mts declarations to .d.ts so
// the `types` export conditions resolve them, and repoint the chunk imports inside them.
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dist = "dist";
for (const name of readdirSync(dist)) {
	if (!name.endsWith(".d.mts")) continue;
	renameSync(join(dist, name), join(dist, name.replace(/\.d\.mts$/, ".d.ts")));
}
// A bundled declaration may import a shared chunk's declarations by its .mjs name, which
// resolves to the .d.mts that was just renamed; TypeScript finds `./x.mjs` → `./x.d.mts`
// only, so point those imports at the .js form, which resolves to `./x.d.ts`.
for (const name of readdirSync(dist)) {
	if (!name.endsWith(".d.ts")) continue;
	const path = join(dist, name);
	const source = readFileSync(path, "utf8");
	const fixed = source.replace(/from "(\.\/[^"]+)\.mjs"/g, 'from "$1.js"');
	if (fixed !== source) writeFileSync(path, fixed);
}
// These are client components: without the directive a server page can't render them.
for (const entry of ["google-button", "sign-in-methods"]) {
	if (!readFileSync(join(dist, `${entry}.mjs`), "utf8").startsWith('"use client";')) {
		throw new Error(`postbuild: dist/${entry}.mjs lost its "use client" directive.`);
	}
}
if (!existsSync(join(dist, "index.d.ts"))) {
	throw new Error("postbuild: dist/index.d.ts is missing.");
}

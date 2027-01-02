import { defineConfig } from "tsdown";

export default defineConfig({
	entry: {
		index: "src/index.ts",
		client: "src/client.ts",
		schema: "src/schema.ts",
		cli: "src/cli.ts",
		"cli-schema": "src/cli-schema.ts",
		next: "src/next.ts",
		testing: "src/testing.ts",
		google: "src/google.ts",
		"google-button": "src/google-button.ts",
		"sign-in-methods": "src/sign-in-methods.ts",
		"client-ip": "src/client-ip.ts",
		"origin-verify": "src/origin-verify.ts",
	},
	format: ["esm"],
	platform: "node",
	// Declarations are emitted by TypeScript 7's native `tsc` (rolldown-plugin-dts picks its
	// tsgo generator when typescript@7 is installed) and bundled into one .d.mts per entry,
	// as in @kornorg/design-system (its ADR-0015).
	dts: true,
	tsconfig: "tsconfig.build.json",
	clean: true,
	treeshake: true,
	// `.mjs` / `.d.mts` (postbuild renames the latter to `.d.ts`).
	fixedExtension: true,
	deps: {
		// Peers are resolved by the consumer, never bundled: one copy of better-auth, Drizzle,
		// Next.js and Zod in the app, so the app's own plugins and tables are the same objects
		// this package checks against. tsdown already externalizes peerDependencies; listing
		// them keeps the contract explicit.
		neverBundle: [
			/^better-auth($|\/)/,
			/^drizzle-orm($|\/)/,
			/^drizzle-kit($|\/)/,
			/^next($|\/)/,
			"next-safe-action",
			/^zod($|\/)/,
			/^react($|\/)/,
			/^@electric-sql\/pglite($|\/)/,
			/^vitest($|\/)/,
		],
	},
});

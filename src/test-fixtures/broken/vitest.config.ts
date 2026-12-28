import { defineConfig } from "vitest/config";

/**
 * The deliberately broken wirings. Its suites are meant to fail, so only
 * ../../testing/broken-wirings.test.ts runs them.
 */
export default defineConfig({
	test: {
		environment: "node",
		include: ["src/test-fixtures/broken/*.broken.ts"],
		testTimeout: 30_000,
		hookTimeout: 60_000,
		maxWorkers: 2,
	},
});

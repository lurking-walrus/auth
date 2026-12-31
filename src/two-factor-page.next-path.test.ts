import { describe, expect, it } from "vitest";
import { safeNextPath } from "./two-factor-page";

describe("safeNextPath", () => {
	it.each([
		"/\t/other.example",
		"/\n/other.example",
		"/\r\\other.example",
		"/.//other.example",
		"/a/..//other.example",
		"//other.example",
		"/\\other.example",
		"https://other.example",
		"notes",
		"",
		null,
		undefined,
	])("falls back for %j", (next) => {
		expect(safeNextPath(next, "/home")).toBe("/home");
	});

	it("never returns a path that a browser resolves to another site", () => {
		for (const next of ["/\t/other.example", "/\n/other.example", "/\r\\other.example"]) {
			const target = new URL(safeNextPath(next), "https://app.example");
			expect(target.origin).toBe("https://app.example");
		}
	});

	it("keeps a path on this site, with its query and fragment", () => {
		expect(safeNextPath("/notes?tab=a#b", "/home")).toBe("/notes?tab=a#b");
		expect(safeNextPath("/settings/security")).toBe("/settings/security");
	});

	it("falls back to the dashboard by default", () => {
		expect(safeNextPath(null)).toBe("/dashboard");
	});
});

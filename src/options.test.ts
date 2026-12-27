import { pgTable, text } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { AccountDeletionBlockedError, errorLabel } from "./account-deletion";
import { type CreateAuthOptions, createAuth } from "./create-auth";
import { createDatabaseInviteStore } from "./signup-invite-store";
import { createTestDb } from "./test-fixtures/db";

const base = {
	secret: "test-secret-test-secret-test-secret-1234",
	baseURL: "http://localhost:3000",
	legalVersion: "2026-01-01",
	sendEmail: async () => {},
};

describe("options that would switch off a protection", () => {
	const refused: [string, Partial<CreateAuthOptions>][] = [
		["CSRF checks off", { advanced: { disableCSRFCheck: true } }],
		["origin checks off", { advanced: { disableOriginCheck: true } }],
		["client addresses off", { advanced: { ipAddress: { disableIpTracking: true } } }],
		["every origin", { trustedOrigins: ["*"] }],
		["every https origin", { trustedOrigins: ["https://*"] }],
		["every origin, double star", { trustedOrigins: ["https://**"] }],
	];
	it.each(refused)("refuses %s", async (_name, options) => {
		const db = await createTestDb();
		expect(() => createAuth({ ...base, db, ...options })).toThrow("refused");
	});

	it("still takes the ordinary ones", async () => {
		const db = await createTestDb();
		const options: Partial<CreateAuthOptions> = {
			trustedOrigins: ["https://*.example.com", "https://app.example.com"],
			advanced: { cookiePrefix: "app" },
		};
		expect(() => createAuth({ ...base, db, ...options })).not.toThrow();
	});
});

it("invitations are read from the table the app gives", async () => {
	const db = await createTestDb();
	const missing = pgTable("other_invite", { id: text("id").primaryKey() });
	const hash = "0".repeat(64);
	expect(await createDatabaseInviteStore(db).isRedeemable(hash)).toBe(false);
	await expect(
		createDatabaseInviteStore(db, missing as never).isRedeemable(hash),
	).rejects.toThrow();
});

describe("errorLabel", () => {
	it("never repeats a database error's message, which lists the query's values", () => {
		const cause = Object.assign(new Error("null value"), { code: "23502" });
		const error = new Error("Failed query: params: person@example.com", { cause });
		expect(errorLabel(error)).toBe("Error (23502)");
		expect(errorLabel("person@example.com")).toBe("unknown error");
	});

	it("keeps a message the app wrote for the person", () => {
		expect(errorLabel(new AccountDeletionBlockedError("Billing is down."))).toContain("Billing");
	});
});

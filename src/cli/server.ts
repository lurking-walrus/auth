/**
 * The server half of command-line sign-in (typescript-template#172): the approval decision,
 * the token and revoke endpoints, the bearer check and the signed-in devices. Each app runs
 * it on its own database, with the tables of `@kornorg/auth/cli/schema`.
 *
 * Codes and tokens are stored only as SHA-256 hashes. Single use and rotation are enforced
 * with a conditional UPDATE … RETURNING, so two concurrent requests can't both win.
 */
import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { z } from "zod/v4";
import { TWO_FACTOR_REQUIRED_ERROR } from "../api-contract";
import { cliAuthCode, cliSession } from "../cli-schema";
import { type DatabaseSource, resolveDatabase } from "../database";
import { ownedBy } from "../ownership";
import { user } from "../schema";
import { needsTwoFactorSetup, TWO_FACTOR_REQUIRED_MESSAGE } from "../two-factor-policy";
import {
	ACCESS_TTL_S,
	bearerAccessToken,
	CODE_TTL_MS,
	cliClientId,
	loopbackRedirect,
	newAccessToken,
	newAuthCode,
	newRefreshToken,
	normalizeAuthCode,
	OOB_REDIRECT_URI,
	parseCliAuthRequest,
	REFRESH_TTL_S,
	sha256Hex,
	verifyPkce,
} from "./protocol";

export type CliAuthOptions = {
	/** The CLI's name, as cli-kit's `Config.Name`. The client id is `<name>-cli`. */
	name: string;
	db: DatabaseSource;
	/**
	 * The same value the app passes `createAuth()`. On (the default), an account without an
	 * authenticator can't approve a CLI, and a token of one is refused.
	 */
	requireTwoFactor?: boolean;
};

/** The signed-in person on the approval page: the session's user. */
export type CliApprover = { id: string };

export type CliDecision =
	/** Send the browser here: the waiting CLI's loopback address. */
	| { ok: true; redirectTo: string }
	/** No browser on the CLI's machine: show this for the person to type there. */
	| { ok: true; code: string }
	| { ok: true; denied: true }
	| { ok: false; error: string };

export type CliUser = {
	id: string;
	name: string;
	email: string;
	emailVerified: boolean;
	role: string;
	twoFactorEnabled: boolean;
	/** The signed-in device making the call. */
	sessionId: string;
};

export type CliDevice = {
	id: string;
	name: string;
	createdAt: Date;
	lastUsedAt: Date | null;
};

/** The token's account still has to set up two-factor sign-in. Answer 403, never go on. */
export class CliTwoFactorRequiredError extends Error {
	override name = "CliTwoFactorRequiredError";
	constructor() {
		super(TWO_FACTOR_REQUIRED_MESSAGE);
	}
}

/** Don't write last_used_at on every request; this resolution is enough for the device list. */
const LAST_USED_RESOLUTION_MS = 5 * 60_000;

const noStore = { "Cache-Control": "no-store", Pragma: "no-cache" };

function oauthError(error: string, description: string) {
	return Response.json(
		{ error, error_description: description },
		{ status: 400, headers: noStore },
	);
}

async function readParams(request: Request): Promise<Record<string, unknown> | null> {
	try {
		const type = request.headers.get("content-type") ?? "";
		if (type.includes("application/x-www-form-urlencoded")) {
			return Object.fromEntries(new URLSearchParams(await request.text()));
		}
		const body: unknown = await request.json();
		return body && typeof body === "object" ? (body as Record<string, unknown>) : null;
	} catch {
		return null;
	}
}

function issue() {
	const access = newAccessToken();
	const refresh = newRefreshToken();
	const now = Date.now();
	return {
		pair: {
			access_token: access,
			token_type: "Bearer",
			expires_in: ACCESS_TTL_S,
			refresh_token: refresh,
			refresh_expires_in: REFRESH_TTL_S,
		},
		columns: {
			accessTokenHash: sha256Hex(access),
			accessExpiresAt: new Date(now + ACCESS_TTL_S * 1000),
			refreshTokenHash: sha256Hex(refresh),
			refreshExpiresAt: new Date(now + REFRESH_TTL_S * 1000),
			lastUsedAt: new Date(now),
		},
	};
}

export function createCliAuth(options: CliAuthOptions) {
	const { name, requireTwoFactor = true } = options;
	const database = () => resolveDatabase(options.db);
	const clientId = cliClientId(name);

	const tokenRequest = z.discriminatedUnion("grant_type", [
		z.object({
			grant_type: z.literal("authorization_code"),
			client_id: z.literal(clientId),
			code: z.string().min(8).max(200),
			code_verifier: z.string().min(43).max(128),
			redirect_uri: z.string().min(1).max(500),
		}),
		z.object({
			grant_type: z.literal("refresh_token"),
			client_id: z.literal(clientId),
			refresh_token: z.string().min(16).max(200),
		}),
	]);

	/** The code is used up even when PKCE then fails. */
	async function exchangeCode(code: string, verifier: string, redirectUri: string) {
		const [row] = await database()
			.update(cliAuthCode)
			.set({ usedAt: new Date() })
			.where(
				and(
					eq(cliAuthCode.codeHash, sha256Hex(normalizeAuthCode(code))),
					isNull(cliAuthCode.usedAt),
					gt(cliAuthCode.expiresAt, new Date()),
				),
			)
			.returning();
		if (!row || row.redirectUri !== redirectUri || !verifyPkce(verifier, row.codeChallenge)) {
			return oauthError("invalid_grant", "The code is invalid, expired or already used.");
		}
		const t = issue();
		await database()
			.insert(cliSession)
			.values({ userId: row.userId, deviceName: row.deviceName, ...t.columns });
		return Response.json(t.pair, { headers: noStore });
	}

	/** Rotation: the presented refresh token stops working. */
	async function refresh(refreshToken: string) {
		const t = issue();
		const [row] = await database()
			.update(cliSession)
			.set(t.columns)
			.where(
				and(
					eq(cliSession.refreshTokenHash, sha256Hex(refreshToken)),
					isNull(cliSession.revokedAt),
					gt(cliSession.refreshExpiresAt, new Date()),
				),
			)
			.returning({ id: cliSession.id });
		if (!row) {
			return oauthError("invalid_grant", `Sign-in expired or was revoked. Run: ${name} login`);
		}
		return Response.json(t.pair, { headers: noStore });
	}

	/**
	 * The access token's owner, or null when there is no token, or it is unknown, expired or
	 * signed out. Only the Authorization header counts, never a cookie, so another site can't
	 * drive a signed-in browser into calling the API. Throws `CliTwoFactorRequiredError`.
	 */
	async function authenticate(request: Request): Promise<CliUser | null> {
		const token = bearerAccessToken(request.headers.get("authorization"));
		if (!token) return null;
		const [row] = await database()
			.select({
				sessionId: cliSession.id,
				lastUsedAt: cliSession.lastUsedAt,
				id: user.id,
				name: user.name,
				email: user.email,
				emailVerified: user.emailVerified,
				role: user.role,
				twoFactorEnabled: user.twoFactorEnabled,
			})
			.from(cliSession)
			.innerJoin(user, eq(user.id, cliSession.userId))
			.where(
				and(
					eq(cliSession.accessTokenHash, sha256Hex(token)),
					isNull(cliSession.revokedAt),
					gt(cliSession.accessExpiresAt, new Date()),
				),
			)
			.limit(1);
		if (!row) return null;
		const { lastUsedAt, ...found } = row;
		const signedIn = { ...found, twoFactorEnabled: found.twoFactorEnabled === true };
		if (needsTwoFactorSetup(signedIn, requireTwoFactor)) throw new CliTwoFactorRequiredError();
		if (!lastUsedAt || Date.now() - lastUsedAt.getTime() > LAST_USED_RESOLUTION_MS) {
			await database()
				.update(cliSession)
				.set({ lastUsedAt: new Date() })
				.where(eq(cliSession.id, found.sessionId));
		}
		return signedIn;
	}

	return {
		clientId,
		requireTwoFactor,

		/** For the approval page: is this a link from the CLI, safe to approve? */
		parseRequest: (query: Record<string, string | string[] | undefined>) =>
			parseCliAuthRequest(name, query),

		/**
		 * Approve or Cancel. Call it only for the user of a browser session, from a server
		 * action, never for a user id a client sent. The query is validated again here.
		 */
		async decide(
			approver: CliApprover,
			input: { query: Record<string, string>; approve: boolean },
		): Promise<CliDecision> {
			const parsed = parseCliAuthRequest(name, input.query);
			if (!parsed.ok) return { ok: false, error: parsed.error };
			const r = parsed.request;
			if (!input.approve) {
				return r.manual
					? { ok: true, denied: true }
					: {
							ok: true,
							redirectTo: loopbackRedirect(r.redirectUri, {
								error: "access_denied",
								state: r.state,
							}),
						};
			}
			if (needsTwoFactorSetup(approver, requireTwoFactor)) {
				return { ok: false, error: TWO_FACTOR_REQUIRED_MESSAGE };
			}
			const code = newAuthCode(r.redirectUri === OOB_REDIRECT_URI);
			await database()
				.insert(cliAuthCode)
				.values({
					codeHash: sha256Hex(code),
					userId: approver.id,
					codeChallenge: r.codeChallenge,
					redirectUri: r.redirectUri,
					deviceName: r.deviceName,
					expiresAt: new Date(Date.now() + CODE_TTL_MS),
				});
			return r.manual
				? { ok: true, code }
				: { ok: true, redirectTo: loopbackRedirect(r.redirectUri, { code, state: r.state }) };
		},

		/** `POST /api/v1/oauth/token`: the authorization_code and refresh_token grants. */
		async token(request: Request): Promise<Response> {
			const raw = await readParams(request);
			if (!raw) return oauthError("invalid_request", "Body must be JSON or form-encoded.");
			if (raw.grant_type !== "authorization_code" && raw.grant_type !== "refresh_token") {
				return oauthError("unsupported_grant_type", "Use authorization_code or refresh_token.");
			}
			const parsed = tokenRequest.safeParse(raw);
			if (!parsed.success) {
				return oauthError("invalid_request", "Missing or malformed parameters.");
			}
			const p = parsed.data;
			return p.grant_type === "authorization_code"
				? exchangeCode(p.code, p.code_verifier, p.redirect_uri)
				: refresh(p.refresh_token);
		},

		/** `POST /api/v1/oauth/revoke` (RFC 7009): `<name> logout`. Always 200. */
		async revoke(request: Request): Promise<Response> {
			const token = (await readParams(request))?.token;
			if (typeof token === "string" && token.length <= 200) {
				await database()
					.update(cliSession)
					.set({ revokedAt: new Date() })
					.where(
						and(eq(cliSession.refreshTokenHash, sha256Hex(token)), isNull(cliSession.revokedAt)),
					);
			}
			return Response.json({}, { headers: { "Cache-Control": "no-store" } });
		},

		authenticate,

		/** Wraps a route handler so it only runs for a signed-in CLI: 401 or 403 otherwise. */
		withCliBearer<Args extends unknown[]>(
			handler: (request: Request, user: CliUser, ...args: Args) => Response | Promise<Response>,
		) {
			return async (request: Request, ...args: Args): Promise<Response> => {
				let found: CliUser | null;
				try {
					found = await authenticate(request);
				} catch (error) {
					if (!(error instanceof CliTwoFactorRequiredError)) throw error;
					return Response.json(
						{
							error: TWO_FACTOR_REQUIRED_ERROR,
							code: "two_factor_required",
							hint: error.message,
						},
						{ status: 403, headers: noStore },
					);
				}
				if (!found) {
					return Response.json(
						{
							error: `Not signed in, or the sign-in expired. Run: ${name} login`,
							code: "unauthenticated",
						},
						{ status: 401, headers: { ...noStore, "WWW-Authenticate": "Bearer" } },
					);
				}
				return handler(request, found, ...args);
			};
		},

		/** The account's signed-in devices, newest sign-in first. */
		async listDevices(userId: string): Promise<CliDevice[]> {
			return database()
				.select({
					id: cliSession.id,
					name: cliSession.deviceName,
					createdAt: cliSession.createdAt,
					lastUsedAt: cliSession.lastUsedAt,
				})
				.from(cliSession)
				.where(
					ownedBy(
						cliSession.userId,
						userId,
						isNull(cliSession.revokedAt),
						gt(cliSession.refreshExpiresAt, new Date()),
					),
				)
				.orderBy(desc(cliSession.createdAt), desc(cliSession.id));
		},

		/** False when the account has no such device, another account's included. */
		async signOutDevice(userId: string, id: string): Promise<boolean> {
			const rows = await database()
				.update(cliSession)
				.set({ revokedAt: new Date() })
				.where(
					ownedBy(cliSession.userId, userId, eq(cliSession.id, id), isNull(cliSession.revokedAt)),
				)
				.returning({ id: cliSession.id });
			return rows.length > 0;
		},
	};
}

export type CliAuth = ReturnType<typeof createCliAuth>;

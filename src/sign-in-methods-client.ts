/**
 * The browser side of connecting sign-in methods: plain `fetch` calls to the app's own auth
 * routes, so it works with any better-auth client, or none.
 */
import { SIGN_IN_METHODS_PATH } from "./sign-in-methods-rules";

export type SignInMethods = {
	hasPassword: boolean;
	/** Whether changes go through without the password. */
	recentSignIn: boolean;
	providers: { id: string; connected: boolean; removable: boolean }[];
};

/** A connection that a completed Google sign-in in this browser is waiting on. */
export type PendingSignInMethod = { provider: string | null; hasPassword: boolean };

export type SignInMethodResult<T = object> =
	({ error: null } & T) | { error: { message: string; code?: string } };

export type SignInMethodsClientOptions = {
	/** Where better-auth is mounted. Default "/api/auth". */
	basePath?: string;
};

export function signInMethodsClient(options: SignInMethodsClientOptions = {}) {
	const base = options.basePath ?? "/api/auth";

	async function call<T extends object>(
		path: string,
		body?: object,
	): Promise<SignInMethodResult<T>> {
		try {
			const response = await fetch(`${base}${path}`, {
				credentials: "same-origin",
				...(body
					? {
							method: "POST",
							headers: { "content-type": "application/json" },
							body: JSON.stringify(body),
						}
					: {}),
			});
			const answer = (await response.json().catch(() => null)) as
				| (T & { message?: string; code?: string })
				| null;
			if (response.ok && answer) return { ...answer, error: null };
			return {
				error: {
					message: answer?.message ?? "Something went wrong. Try again.",
					code: answer?.code,
				},
			};
		} catch {
			return { error: { message: "Couldn't reach the server. Try again." } };
		}
	}

	/** Sends the browser to the provider; an answer means it didn't go. */
	async function connect(input: {
		provider?: "google" | "apple" | "microsoft";
		/** Where to come back to, connected. */
		callbackURL: string;
		/** Where to come back to with `?error=<code>` when the provider's answer is refused. */
		errorCallbackURL: string;
		/** Needed when the sign-in isn't recent. */
		password?: string;
		additionalParams?: Record<string, string>;
	}): Promise<SignInMethodResult> {
		const answer = await call<{ url: string }>("/link-social", {
			provider: "google",
			...input,
		});
		if (answer.error) return answer;
		window.location.assign(answer.url);
		return { error: null };
	}

	return {
		list: () => call<SignInMethods>(SIGN_IN_METHODS_PATH),
		pending: () => call<PendingSignInMethod>(`${SIGN_IN_METHODS_PATH}/pending`),
		connect,
		/**
		 * Call after a sign-in that wasn't with Google (password, and the second factor where
		 * there is one). Starts the waiting connection, if there is one for this account, and
		 * answers true: the browser is leaving, so don't navigate.
		 */
		async finishConnecting(input: {
			callbackURL: string;
			errorCallbackURL: string;
		}): Promise<boolean> {
			const answer = await call<{ provider: string | null }>(
				`${SIGN_IN_METHODS_PATH}/pending/finish`,
				{},
			);
			if (answer.error || answer.provider !== "google") return false;
			const started = await connect({
				provider: "google",
				...input,
				additionalParams: { prompt: "" },
			});
			return started.error === null;
		},
		disconnect: (input: { provider: string; password?: string }) =>
			call(`${SIGN_IN_METHODS_PATH}/disconnect`, input),
		addPassword: (input: { newPassword: string }) =>
			call(`${SIGN_IN_METHODS_PATH}/password`, input),
	};
}

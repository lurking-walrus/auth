"use client";

/**
 * `@kornorg/auth/sign-in-methods`: the prompt on the sign-in page and the "Sign-in methods"
 * section of an account page. No styles of their own: pass `classNames`. The rules are the
 * server's (./link-accounts.ts); these only ask it.
 */
import {
	createElement as h,
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useState,
} from "react";
import { socialErrorMessage } from "./google-client";
import {
	type SignInMethods as Methods,
	type PendingSignInMethod,
	type SignInMethodResult,
	signInMethodsClient,
} from "./sign-in-methods-client";
import { SIGN_IN_METHOD_ERROR } from "./sign-in-methods-rules";

/**
 * On a sign-in or sign-up page, given its `?error=` code: the connection waiting on a password,
 * `null` when there is none, `undefined` while asking. Only `account_not_linked` asks, and the
 * answer is yes only in the browser that has just completed that Google sign-in.
 */
export function usePendingSignInMethod(
	errorCode: string | null | undefined,
	options: { basePath?: string } = {},
): PendingSignInMethod | null | undefined {
	const asks = errorCode === "account_not_linked";
	const [pending, setPending] = useState<PendingSignInMethod | null | undefined>(
		asks ? undefined : null,
	);
	const { basePath } = options;
	useEffect(() => {
		if (!asks) return;
		let live = true;
		void signInMethodsClient({ basePath })
			.pending()
			.then((answer) => {
				if (live) setPending(answer.error || !answer.provider ? null : answer);
			});
		return () => {
			live = false;
		};
	}, [asks, basePath]);
	return asks ? pending : null;
}

/** "You already have an Acorn account with this email. Enter your password …" */
export function connectPromptMessage(appName: string, pending: { hasPassword: boolean }) {
	const article = /^[aeiou]/i.test(appName) ? "an" : "a";
	const found = `You already have ${article} ${appName} account with this email.`;
	return pending.hasPassword
		? `${found} Enter your password to connect Google.`
		: `${found} Sign in the way you did before, then connect Google from your account settings.`;
}

export type ConnectPromptProps = {
	appName: string;
	/** The page's `?error=` code. */
	errorCode: string | null | undefined;
	basePath?: string;
	className?: string;
	errorClassName?: string;
};

/**
 * The page's message for a refused Google sign-in: the prompt to connect when one is waiting,
 * otherwise the plain error, otherwise nothing.
 */
export function ConnectPrompt(props: ConnectPromptProps) {
	const { appName, errorCode, basePath, className, errorClassName } = props;
	const pending = usePendingSignInMethod(errorCode, { basePath });
	if (pending === undefined) return null;
	if (pending) {
		return h("p", { role: "status", className }, connectPromptMessage(appName, pending));
	}
	const message = socialErrorMessage(errorCode);
	return message ? h("p", { role: "alert", className: errorClassName }, message) : null;
}

export type SignInMethodsClassNames = Partial<
	Record<
		| "root"
		| "row"
		| "name"
		| "status"
		| "text"
		| "error"
		| "form"
		| "label"
		| "input"
		| "button"
		| "secondaryButton",
		string
	>
>;

export type SignInMethodsProps = {
	/** The page this section is on: where Google brings the person back to, errors included. */
	callbackURL: string;
	/** That page's `?error=` code. */
	errorCode?: string | null;
	/** Where better-auth is mounted. Default "/api/auth". */
	basePath?: string;
	classNames?: SignInMethodsClassNames;
};

type Action = "connect" | "disconnect" | "add";

export function SignInMethods(props: SignInMethodsProps) {
	const { callbackURL, errorCode, basePath, classNames: c = {} } = props;
	const client = useMemo(() => signInMethodsClient({ basePath }), [basePath]);
	const [methods, setMethods] = useState<Methods | null>(null);
	const [asking, setAsking] = useState<Action | null>(null);
	const [password, setPassword] = useState("");
	const [confirm, setConfirm] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(() => socialErrorMessage(errorCode));
	const [done, setDone] = useState<string | null>(null);

	const load = useCallback(async () => {
		const answer = await client.list();
		if (answer.error) setError(answer.error.message);
		else setMethods(answer);
	}, [client]);
	useEffect(() => {
		void load();
	}, [load]);

	if (!methods) {
		return h("p", { className: error ? c.error : c.text }, error ?? "Loading…");
	}
	const google = methods.providers.find((p) => p.id === "google");

	const close = () => {
		setAsking(null);
		setPassword("");
		setConfirm("");
	};

	async function run(action: Action, typed?: string) {
		setError(null);
		setDone(null);
		setBusy(true);
		let result: SignInMethodResult;
		if (action === "connect") {
			result = await client.connect({
				provider: "google",
				callbackURL,
				errorCallbackURL: callbackURL,
				...(typed ? { password: typed } : {}),
			});
			// The browser is on its way to Google.
			if (!result.error) return;
		} else if (action === "disconnect") {
			result = await client.disconnect({
				provider: "google",
				...(typed ? { password: typed } : {}),
			});
		} else {
			result = await client.addPassword({ newPassword: typed ?? "" });
		}
		setBusy(false);
		if (result.error) {
			setError(result.error.message);
			// The sign-in stopped being recent while the page was open.
			if (result.error.code === SIGN_IN_METHOD_ERROR.reauthRequired) await load();
			return;
		}
		close();
		setDone(action === "add" ? "Password added." : "Google disconnected.");
		await load();
	}

	/** Runs it, or asks for the password first when the sign-in isn't recent. */
	const start = (action: Action) => {
		setError(null);
		setDone(null);
		if (action !== "add" && methods.recentSignIn) void run(action);
		else setAsking(action);
	};

	const button = (label: string, onClick: () => void, className = c.button) =>
		h("button", { type: "button", className, disabled: busy, onClick }, label);

	const field = (id: string, label: string, value: string, set: (v: string) => void) =>
		h(
			"label",
			{ className: c.label, htmlFor: id },
			label,
			h("input", {
				id,
				type: "password",
				className: c.input,
				value,
				required: true,
				autoComplete: asking === "add" ? "new-password" : "current-password",
				onChange: (event: { target: { value: string } }) => set(event.target.value),
			}),
		);

	const form = (action: Action, submit: string, fields: ReactNode[]) =>
		h(
			"form",
			{
				// Sent before the script has loaded, a form without a method puts its fields in the address.
				method: "post",
				className: c.form,
				onSubmit: (event: { preventDefault: () => void }) => {
					event.preventDefault();
					if (action === "add" && password !== confirm) {
						setError("Passwords don't match.");
						return;
					}
					void run(action, password);
				},
			},
			...fields,
			h("button", { type: "submit", className: c.button, disabled: busy }, submit),
			button("Cancel", close, c.secondaryButton),
		);

	const row = (name: string, status: string, ...rest: ReactNode[]) =>
		h(
			"div",
			{ className: c.row, "data-method": name.toLowerCase() },
			h("p", { className: c.name }, name),
			h("p", { className: c.status }, status),
			...rest,
		);

	const passwordRow = () => {
		if (methods.hasPassword) return row("Password", "Set");
		if (!methods.recentSignIn) {
			return row(
				"Password",
				"Not set",
				h(
					"p",
					{ className: c.text },
					"To add a password, sign out, sign in with Google again, then come back here right away.",
				),
			);
		}
		return row(
			"Password",
			"Not set",
			asking === "add"
				? form("add", "Save password", [
						field("new-password", "New password", password, setPassword),
						field("confirm-password", "Confirm password", confirm, setConfirm),
					])
				: button("Add a password", () => start("add")),
		);
	};

	const googleRow = () => {
		if (!google) return null;
		const action: Action = google.connected ? "disconnect" : "connect";
		const label = google.connected ? "Disconnect Google" : "Connect Google";
		const status = google.connected ? "Connected" : "Not connected";
		if (google.connected && !google.removable) {
			return row(
				"Google",
				status,
				h(
					"p",
					{ className: c.text },
					"Google is the only way you sign in. Add a password before disconnecting it.",
				),
			);
		}
		if (!methods.recentSignIn && !methods.hasPassword) {
			return row(
				"Google",
				status,
				h("p", { className: c.text }, "To change this, sign out and sign in again first."),
			);
		}
		return row(
			"Google",
			status,
			asking === action
				? form(action, label, [field("current-password", "Your password", password, setPassword)])
				: button(label, () => start(action), google.connected ? c.secondaryButton : c.button),
		);
	};

	return h(
		"div",
		{ className: c.root },
		passwordRow(),
		googleRow(),
		error ? h("p", { role: "alert", className: c.error }, error) : null,
		done ? h("p", { role: "status", className: c.text }, done) : null,
	);
}

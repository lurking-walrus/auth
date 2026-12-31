"use client";

/**
 * `@kornorg/auth/google-button`: the "Continue with Google" button, to Google's branding rules
 * (developers.google.com/identity/branding-guidelines): the four-colour G on white, never
 * recoloured or stretched, and one of the three approved texts.
 *
 * Inline styles only, so it looks the same whatever CSS an app uses. A CSP needs
 * `style-src 'unsafe-inline'` for them in the server-rendered HTML.
 */
import { type CSSProperties, createElement, type FocusEvent, useState } from "react";

export type GoogleButtonProps = {
	/** Which page it is on. The text is the same unless `label` says otherwise. */
	mode: "sign-in" | "sign-up";
	onClick: () => void;
	disabled?: boolean;
	/** Google's light (default), dark or neutral button. */
	theme?: "light" | "dark" | "neutral";
	/** Default "Continue with Google". Google allows only these. */
	label?: "Continue with Google" | "Sign in with Google" | "Sign up with Google";
	className?: string;
	/** For layout (width, margin). Google's colours and the 44px height stay. */
	style?: CSSProperties;
};

const THEMES = {
	light: { backgroundColor: "#FFFFFF", border: "1px solid #747775", color: "#1F1F1F" },
	dark: { backgroundColor: "#131314", border: "1px solid #8E918F", color: "#E3E3E3" },
	neutral: { backgroundColor: "#F2F2F2", border: "1px solid transparent", color: "#1F1F1F" },
} as const;

const G_PATHS = [
	[
		"#EA4335",
		"M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z",
	],
	[
		"#4285F4",
		"M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z",
	],
	[
		"#FBBC05",
		"M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z",
	],
	[
		"#34A853",
		"M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z",
	],
] as const;

/** The G, 18px on a 24px white tile, so it is on white in every theme. */
function googleMark() {
	return createElement(
		"span",
		{
			style: {
				display: "inline-flex",
				flexShrink: 0,
				padding: 3,
				borderRadius: 4,
				backgroundColor: "#FFFFFF",
			},
		},
		createElement(
			"svg",
			{
				viewBox: "0 0 48 48",
				width: 18,
				height: 18,
				style: { display: "block", width: 18, height: 18 },
				"aria-hidden": true,
				focusable: false,
			},
			G_PATHS.map(([fill, d]) => createElement("path", { key: fill, fill, d })),
		),
	);
}

export function GoogleButton({
	mode,
	onClick,
	disabled,
	theme = "light",
	label = "Continue with Google",
	className,
	style,
}: GoogleButtonProps) {
	const [focused, setFocused] = useState(false);
	// A `background` shorthand would fight the fill below.
	const { background: _background, ...layout } = style ?? {};
	return createElement(
		"button",
		{
			type: "button",
			onClick,
			disabled,
			className,
			"data-mode": mode,
			// Inline styles can't say :focus-visible, so ask the element.
			onFocus: (event: FocusEvent<HTMLButtonElement>) =>
				setFocused(event.currentTarget.matches(":focus-visible")),
			onBlur: () => setFocused(false),
			style: {
				display: "inline-flex",
				alignItems: "center",
				justifyContent: "center",
				gap: 10,
				padding: "0 12px",
				borderRadius: 4,
				fontFamily: "Roboto, Arial, sans-serif",
				fontSize: 14,
				lineHeight: "20px",
				fontWeight: 500,
				whiteSpace: "nowrap",
				cursor: disabled ? "not-allowed" : "pointer",
				opacity: disabled ? 0.5 : 1,
				...layout,
				...THEMES[theme],
				minHeight: 44,
				// Left to the browser until focused, so its own ring is never removed.
				...(focused ? { outline: "3px solid #4285F4", outlineOffset: 2 } : {}),
			},
		},
		googleMark(),
		createElement("span", null, label),
	);
}

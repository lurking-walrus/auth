import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GoogleButton, type GoogleButtonProps } from "./google-button";

const render = (props: Partial<GoogleButtonProps> = {}) =>
	renderToStaticMarkup(
		createElement(GoogleButton, { mode: "sign-in", onClick: () => {}, ...props }),
	);

describe("GoogleButton", () => {
	it("renders on the server: a plain button, Google's text and a hidden four-colour G", () => {
		const html = render();
		expect(html).toContain('type="button"');
		expect(html).toContain("Continue with Google");
		expect(html).toContain('aria-hidden="true"');
		expect(html).toContain("min-height:44px");
		for (const colour of ["#EA4335", "#4285F4", "#FBBC05", "#34A853"]) {
			expect(html).toContain(`fill="${colour}"`);
		}
		// The browser's own focus ring is left alone.
		expect(html).not.toContain("outline");
	});

	it.each([
		["light", "#FFFFFF", "#747775", "#1F1F1F"],
		["dark", "#131314", "#8E918F", "#E3E3E3"],
		["neutral", "#F2F2F2", "transparent", "#1F1F1F"],
	] as const)("%s uses Google's colours", (theme, fill, stroke, text) => {
		const html = render({ theme });
		expect(html).toContain(`background-color:${fill}`);
		expect(html).toContain(`border:1px solid ${stroke}`);
		expect(html).toContain(`color:${text}`);
	});

	it("keeps the colours and height over an app's style, which can lay it out", () => {
		const html = render({
			style: { width: "100%", background: "red", color: "red", minHeight: 10 },
			className: "mt-4",
			label: "Sign up with Google",
			disabled: true,
		});
		expect(html).toContain("width:100%");
		expect(html).toContain('class="mt-4"');
		expect(html).toContain("Sign up with Google");
		expect(html).toContain("disabled");
		expect(html).toContain("min-height:44px");
		expect(html).not.toContain("red");
	});
});

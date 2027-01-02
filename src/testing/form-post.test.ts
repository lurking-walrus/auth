import { describe, expect, it } from "vitest";
import { formPostProblems } from "./form-post";

const password = '<input type="password" name="password"/>';

describe("formPostProblems", () => {
	it.each([
		["lower case", `<form method="post">${password}</form>`],
		["upper case, as React renders a server action", `<form method="POST">${password}</form>`],
		[
			"among other attributes",
			`<form class="a>b" novalidate method='post' id=f>${password}</form>`,
		],
		["spaces around the equals sign", `<form method = "post">${password}</form>`],
		["several", `<form method="post">${password}</form><form method="post"></form>`],
	])("passes a form that posts: %s", (_, html) => {
		expect(formPostProblems(html)).toEqual([]);
	});

	it.each([
		["GET", `<form method="get">${password}</form>`, 'method="get"'],
		["no method", `<form>${password}</form>`, "no method"],
		["an empty method", `<form method="">${password}</form>`, 'method=""'],
		["another attribute's name", `<form data-method="post">${password}</form>`, "no method"],
		["another attribute's value", `<form title=' method="post"'>${password}</form>`, "no method"],
		["two methods, GET first", `<form method="get" method="post"></form>`, 'method="get"'],
		["no password field", '<form><input type="email" name="email"/></form>', "no method"],
	])("reports a form with %s", (_, html, said) => {
		expect(formPostProblems(html)).toEqual([`form 1 has ${said}: add method="post"`]);
	});

	it("reports each form that does not post, by its place", () => {
		const html = '<form></form><form method="post"></form><form method="GET"></form>';
		expect(formPostProblems(html)).toEqual([
			'form 1 has no method: add method="post"',
			'form 3 has method="GET": add method="post"',
		]);
	});

	it("reports a button that overrides the method", () => {
		const html = `<form method="post">${password}<button formMethod="get">Go</button></form>`;
		expect(formPostProblems(html)).toEqual([
			`a <button> has formmethod="get", which overrides its form's method`,
		]);
	});

	it.each([
		["nothing", ""],
		["a page without one", `<main>${password}</main>`],
		["one only in a script", `<script>const s = '<form method="post"></form>';</script>`],
		["one only in a comment", '<!-- <form method="post"></form> -->'],
		["one only in an attribute", `<div data-html='<form method="post">'></div>`],
		["one whose tag never closes", '<form method="post"'],
		["many comment openings", "<!--".repeat(100_000)],
		["many unclosed quotes", '<a"'.repeat(100_000)],
	])("reports HTML with no form: %s", (_, html) => {
		expect(formPostProblems(html)).toEqual(["no <form> in this HTML, so nothing was checked"]);
	});
});

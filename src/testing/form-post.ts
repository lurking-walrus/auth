/**
 * What a server sends has to work before its script has loaded, and then the browser submits
 * the form itself. A form without `method="post"` is sent with GET, which puts its fields, a
 * password among them, in the address bar, the history and the request logs.
 */

// Comments and the text of scripts and styles come first, so a "<form" inside one isn't a form.
// A tag is read whole, quoted values included, so neither is one inside an attribute.
const MARKUP =
	/<!--[\s\S]*?-->|<(script|style)\b[\s\S]*?<\/\1\s*>|<([a-z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/gi;
const ATTRIBUTE = /([^\s"'/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+)))?/g;

function attributes(source: string): Map<string, string> {
	const found = new Map<string, string>();
	for (const [, name, double, single, bare] of source.matchAll(ATTRIBUTE)) {
		const key = (name ?? "").toLowerCase();
		// A browser keeps the first of two attributes with one name.
		if (!found.has(key)) found.set(key, double ?? single ?? bare ?? "");
	}
	return found;
}

/**
 * What is wrong with how the forms in `html` submit; empty when every one posts. Pass the
 * server's rendering of a component that holds an auth form:
 *
 *   expect(formPostProblems(renderToStaticMarkup(<ResetPasswordForm token="t" />))).toEqual([]);
 *
 * Every `<form>` must say `method="post"`, whatever fields it has, and no `formmethod` may say
 * otherwise. HTML with no form at all is a problem too: nothing was checked.
 */
export function formPostProblems(html: string): string[] {
	const problems: string[] = [];
	let forms = 0;
	for (const [, , tag, rest] of html.matchAll(MARKUP)) {
		if (!tag) continue;
		const name = tag.toLowerCase();
		const given = attributes(rest ?? "");
		if (name === "form") {
			forms += 1;
			const method = given.get("method");
			if (method?.toLowerCase() !== "post") {
				const said = method === undefined ? "no method" : `method="${method}"`;
				problems.push(`form ${forms} has ${said}: add method="post"`);
			}
		}
		const override = given.get("formmethod");
		if (override !== undefined && override.toLowerCase() !== "post") {
			problems.push(`a <${name}> has formmethod="${override}", which overrides its form's method`);
		}
	}
	if (forms === 0) problems.push("no <form> in this HTML, so nothing was checked");
	return problems;
}

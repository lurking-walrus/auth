/**
 * What a server sends has to work before its script has loaded, and then the browser submits
 * the form itself. A form without `method="post"` is sent with GET, which puts its fields, a
 * password among them, in the address bar, the history and the request logs.
 */

// Read by position, as a browser does, not with one expression over the whole page: comments and
// the text of scripts and styles are skipped, and a quoted value is taken whole, so a "<form"
// inside any of them isn't a form. Every pattern is sticky, tried at one place only.
const TAG_NAME = /[a-z][^\s/>]*/iy;
const GAP = /[\s/]*/y;
const ATTRIBUTE_NAME = /[^\s/>][^\s/>=]*/y;
const SPACE = /\s*/y;
const BARE_VALUE = /[^\s>]*/y;

type Tag = { name: string; attributes: Map<string, string> };

/** Every opening tag in `html` that is closed with ">". */
function openingTags(html: string): Tag[] {
	const tags: Tag[] = [];
	let at = 0;
	const take = (pattern: RegExp): string | undefined => {
		pattern.lastIndex = at;
		const found = pattern.exec(html)?.[0];
		if (found !== undefined) at += found.length;
		return found;
	};
	/** Moves past the next `end`, or to the end of the page. */
	const skipPast = (end: string): string => {
		const found = html.indexOf(end, at);
		const skipped = html.slice(at, found < 0 ? html.length : found);
		at = found < 0 ? html.length : found + end.length;
		return skipped;
	};
	const lower = html.toLowerCase();

	while (at < html.length) {
		skipPast("<");
		if (html.startsWith("!--", at)) {
			skipPast("-->");
			continue;
		}
		const name = take(TAG_NAME)?.toLowerCase();
		if (!name) continue;
		const attributes = new Map<string, string>();
		for (;;) {
			take(GAP);
			const key = take(ATTRIBUTE_NAME)?.toLowerCase();
			if (!key) break;
			let value = "";
			take(SPACE);
			if (html[at] === "=") {
				at += 1;
				take(SPACE);
				const quote = html[at];
				if (quote === '"' || quote === "'") {
					at += 1;
					value = skipPast(quote);
				} else value = take(BARE_VALUE) ?? "";
			}
			// A browser keeps the first of two attributes with one name.
			if (!attributes.has(key)) attributes.set(key, value);
		}
		if (html[at] !== ">") continue;
		tags.push({ name, attributes });
		if (name === "script" || name === "style") {
			const end = lower.indexOf(`</${name}`, at);
			at = end < 0 ? html.length : end;
		}
	}
	return tags;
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
	for (const { name, attributes } of openingTags(html)) {
		if (name === "form") {
			forms += 1;
			const method = attributes.get("method");
			if (method?.toLowerCase() !== "post") {
				const said = method === undefined ? "no method" : `method="${method}"`;
				problems.push(`form ${forms} has ${said}: add method="post"`);
			}
		}
		const override = attributes.get("formmethod");
		if (override !== undefined && override.toLowerCase() !== "post") {
			problems.push(`a <${name}> has formmethod="${override}", which overrides its form's method`);
		}
	}
	if (forms === 0) problems.push("no <form> in this HTML, so nothing was checked");
	return problems;
}

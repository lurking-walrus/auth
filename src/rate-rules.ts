/**
 * Per-path limits on better-auth's limiter, per client IP (typescript-template#161, from
 * career-manager's auth-rate-limit.ts). Stricter than the built-ins where a guess is
 * possible: the built-in sign-in rule (3 per 10 s) still allows about 1,000 tries an hour.
 * A person mistyping a password never meets these; a script feels them at once.
 */
export const AUTH_RATE_RULES: Record<string, { window: number; max: number }> = {
	// Password guessing.
	"/sign-in/email": { window: 60, max: 5 },
	// Starts a redirect; cheap, still bounded.
	"/sign-in/social": { window: 60, max: 10 },
	"/sign-up/email": { window: 3600, max: 10 },
	// A 6-digit code is a million guesses; this budget is what makes it a factor.
	"/two-factor/*": { window: 60, max: 5 },
	// Each of these lands in someone's inbox.
	"/request-password-reset": { window: 3600, max: 5 },
	"/forget-password": { window: 3600, max: 5 },
	"/send-verification-email": { window: 3600, max: 5 },
	"/reset-password": { window: 3600, max: 10 },
	"/reset-password/*": { window: 3600, max: 20 },
};

/** One limit: `max` requests in `window` seconds. `false` turns the limit off for that path. */
export type RateRule = { window: number; max: number } | false;

export type RateLimitOptions = {
	/** Default true. Off is for local development and end-to-end tests only. */
	enabled?: boolean;
	/** Merged over `AUTH_RATE_RULES` by path; a path may end in `*`. */
	rules?: Record<string, RateRule>;
};

const positiveInteger = (n: unknown) => Number.isSafeInteger(n) && (n as number) > 0;

/** Why `createAuth()` can't use this `rateLimit` option, or null. */
export function rateLimitRefusal(options: RateLimitOptions | undefined): string | null {
	if (options?.enabled !== undefined && typeof options.enabled !== "boolean") {
		return "`rateLimit.enabled` must be true or false";
	}
	for (const [path, rule] of Object.entries(options?.rules ?? {})) {
		if (!path.startsWith("/")) return `\`rateLimit.rules\`: "${path}" must start with "/"`;
		if (rule !== false && !(positiveInteger(rule?.window) && positiveInteger(rule?.max))) {
			return `\`rateLimit.rules["${path}"]\` needs a positive integer \`window\` and \`max\`, or false`;
		}
	}
	return null;
}

/**
 * The package's rules with the app's over them. better-auth takes the first key that matches,
 * so exact paths come before wildcards (an app's `/two-factor/verify-totp` beats our
 * `/two-factor/*`), and an app's wildcard before ours.
 */
export function mergeRateRules(rules?: Record<string, RateRule>): Record<string, RateRule> {
	if (!rules) return AUTH_RATE_RULES;
	const ours = Object.entries(AUTH_RATE_RULES).filter(([path]) => !Object.hasOwn(rules, path));
	const entries = [...Object.entries(rules), ...ours];
	const wildcard = ([path]: [string, RateRule]) => (path.includes("*") ? 1 : 0);
	return Object.fromEntries(entries.sort((a, b) => wildcard(a) - wildcard(b)));
}

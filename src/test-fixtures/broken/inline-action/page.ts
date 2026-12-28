/** A server action declared inside a file: discovery can't call it, so it refuses the file. */
export function page() {
	async function eraseEverything() {
		"use server";
	}
	return eraseEverything;
}

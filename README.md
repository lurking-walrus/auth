# @kornorg/auth

Shared sign-in and permissions for Lurking Walrus apps, built from the
`typescript-template` setup (better-auth, Drizzle, Postgres) and published as a
versioned npm package. Each app runs it on its own database, pins a version, and
takes each new version as a Dependabot PR that must pass that app's own tests.

Design: [typescript-template#167](https://github.com/lurking-walrus/typescript-template/issues/167).
Standard: `standards/engineering.md` in the org standards repository ("Authentication and authorization").

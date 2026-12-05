# Contributing to Vayu

Thanks for helping. Bug reports, fixes and small improvements are all welcome. For a larger change or a new
feature, open an issue first so we can agree on the approach before you write it.

## Setting up

Follow "Running it locally" in [README.md](README.md). You need your own Convex dev deployment and Clerk
application; an OpenAI key is only needed for the chat agent. Read [ARCHITECTURE.md](ARCHITECTURE.md) for how the
code is laid out and the rules it keeps.

## Making a change

1. Fork the repository and create a branch from `main`.
2. Keep the change focused: one fix or feature per pull request.
3. Add or update tests. Backend changes need convex-test coverage in `convex/**/*.test.ts`, including a case where
   another trader is refused.
4. Run the checks before you push:
   ```sh
   npm test
   npx vitest run -c vitest.ui.config.mts
   npx next typegen && npx tsc --noEmit
   npx eslint convex
   ```
5. Open a pull request and fill in the template. CI runs the same checks.

## Ground rules

- Never commit keys, tokens, `.env*` files or real trading data. Test fixtures must be made up.
- Trader data stays the trader's: don't add code that sends journal contents, notes or prompts to a third party.
- Keep the journal honest: unknown values stay unknown (`null`), and anything the agent writes needs the trader's
  approval unless they chose otherwise.

## Licence

Vayu is licensed under the [GNU AGPL v3.0](LICENSE). By contributing, you agree that your contributions are
licensed under the same terms.

Please follow the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems as described in
[SECURITY.md](SECURITY.md), not in a public issue.

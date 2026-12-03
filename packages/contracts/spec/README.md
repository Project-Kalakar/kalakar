
# Kalakar wire contracts

Run `pnpm build` followed by `pnpm contracts:generate` to regenerate both files. CI runs
`pnpm contracts:check` after the build and fails if either checked-in file differs.

- `openapi.json` describes the seed host's health endpoints and the admin HTTP operations.
  The console and BFF share the same input and response definitions.
- `asyncapi.json` describes the event envelope and the published messages in the runtime
  event registry. The compatibility tests continue to check each event against its published
  versioned schema.

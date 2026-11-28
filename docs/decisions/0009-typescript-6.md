# 0009 · TypeScript 6.0.3, not 7

- **Date:** 28 November 2026
- **Decided by:** the founder
- **Asked for:** stage 0, tasks 0.04–0.05 (an exception to decision 0003)

## Question

TypeScript's latest stable release is 7.0.2, the native rewrite. Its programming interface is
published only as "unstable", and the tools that read types do not support it yet (npm
registry, 28 Nov 2026):

- `typescript-eslint` 8.74.0 accepts TypeScript `>=4.8.4 <6.1.0`;
- `ts-jest` 29.4.15 accepts `>=4.3 <7`;
- `@nestjs/schematics` 12.0.17 asks for `^6.0.0`.

Which TypeScript?

## Answer

TypeScript **6.0.3**, the newest version every tool supports. Move to 7 when the linting and
test tools support it.

## Consequences

- Type-aware lint rules stay available (for example, unhandled promises, which matter in money
  code).
- Every other tool is at its latest stable version (decision 0003). TypeScript was the only
  conflict found.

# Boundary-check fixture

A miniature repository with planted violations of the folder-boundary rules
(`.dependency-cruiser.mjs`). `infra/tools/boundaries-selftest.mjs` runs the real check on a
copy of it and passes only if exactly the planted violations are reported. Never imported by
real code; excluded from ESLint, TypeScript and the real boundary check.

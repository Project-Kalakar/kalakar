# /design-sync notes: Kalakar

The design system synced to the claude.ai artifact named in `artifact.json` ("Kalakar") is
`@kalakar/ui`, package shape, no Storybook. First synced 7 Dec 2026, at the founder's request, in the
admin console's placeholder look; the founder will sync again once the buyer site design exists
(decision 0051).

## How this repo builds

- **Converter tools** live in `.ds-sync/` (gitignored), installed with npm from that folder (npm runs
  there; it refuses the repository root). Cache on D: (`npm_config_cache=D:/Kalakar-temp/npm-cache`).
  esbuild and ts-morph were installed with `--before=2026-11-30` (the repo's release-age policy);
  `playwright@1.65.2` exact, the repo's own version, because its Chromium build 1255 is already in
  `D:/Kalakar-temp/playwright`: set `PLAYWRIGHT_BROWSERS_PATH=D:/Kalakar-temp/playwright` for validate,
  capture and the driver. Nothing is downloaded for the browser.
- **`--node-modules ./apps/web-admin/node_modules`**: it has `react`, `react-dom`, `@types/react` and
  the `@kalakar/ui` workspace link. `packages/ui/node_modules` has no `react-dom`. No `--entry`.
- **`buildCmd`** (run it from Git Bash before the converter): builds `@kalakar/ui`, builds the admin
  console, and copies its compiled CSS to `packages/ui/dist/styles.css`.
- **Stylesheet:** `@kalakar/ui` ships no CSS. Its Tailwind classes are compiled by the admin console
  (`apps/web-admin/src/style.css` has `@source` on `packages/ui/src`), so the design system ships the
  admin console's whole built stylesheet. `cssEntry` must lie inside the package, hence the copy into
  `dist/` (gitignored, never committed). The stylesheet includes the console's global base rules
  (inputs, selects, tables, focus ring, page colours), which `Field` and `Select` depend on.
- **`componentSrcMap` names all four controls:** `packages/ui/package.json` gives its types only under
  `exports["."].types`, with no top-level `types`, so the converter's `.d.ts` entry finds nothing
  (`[ZERO_MATCH]`). **A new control added to `@kalakar/ui` is left out silently until it is added to
  `componentSrcMap`** (and to `dtsPropsFor`, and gets a preview).
- **`dtsPropsFor` is hand-written for all four** from `packages/ui/src/controls.tsx`: the converter
  dropped the native attributes the controls pass on (`type`, `disabled`, `onClick`, `onChange`, ...)
  and gave `Field` a `children` prop it cannot take (it spreads into an `<input>`). `Notice` has no
  named props type at all.

- **The repo's checks cover `.design-sync/`:** Prettier checks the previews and the JSON (run
  `pnpm exec prettier --write .design-sync/previews` after editing one, then rebuild and re-grade, since
  the grade follows the source). ESLint ignores `.design-sync/**`, `.ds-sync/**` and `ds-bundle/**`
  (`eslint.config.mjs`): the previews are in no tsconfig.
- **The artifact's index title is "Design System"** (what its page wrote when it was made); the
  artifact itself is named "Kalakar". The sync keeps the index's title as it finds it.

## Decisions by the founder (7 Dec 2026)

- Sync now, in the placeholder look; sync again after the buyer site design.
- Artifact name "Kalakar".
- **Fonts:** the admin stylesheet names Inter first but never loads it; the founder chose the system
  font (Segoe UI on Windows), as the console really shows. `[FONT_MISSING] "Cambria", "Inter"` is
  accepted: Cambria is only in Tailwind's default serif stack, which no control uses.
- All four controls get authored previews.

## Known render warns

- `[FONT_MISSING] "Cambria", "Inter"`: accepted, see above.
- The contact sheet crops each card's three-across grid at the right edge; the full card screenshot
  (`_screenshots/general__<Name>.png`) is whole. Not a fault. The beige under each cell in the review
  sheets is the console's page background (`#f5f5f0`).

## Re-sync risks

- **The stylesheet is the admin console's whole build:** a class added or removed anywhere in
  `apps/web-admin` changes `components/bundle.css`, and the class table in `conventions.md` can drift.
  Re-check it (every class it names must be in `ds-bundle/_ds_bundle.css`).
- **The founder's design (0051) restyles the controls:** then rewrite the previews' layout classes,
  the colour rows of `conventions.md` and its first paragraph ("no brand typeface"), and look again
  at the font decision.
- `dtsPropsFor` and `componentSrcMap` are tied to `controls.tsx`: a changed prop or a new control needs
  them updated by hand. Adding a top-level `"types": "./dist/index.d.ts"` to `packages/ui/package.json`
  would let the converter find the controls itself (a code change: ask the founder first).
- Colours are fixed hex values in classes, not tokens: the artifact's Colors page shows almost nothing.
- The previews use synthetic wording taken from the console's own screens (no real people).

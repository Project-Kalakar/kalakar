// Folder boundaries (plan §B1.1; checklist 0.06, run in CI as 0.24).
// Paths are matched after resolution, so an import through a workspace package name
// (for example `@kalakar/svc-identity`) is judged by the folder it really lands in.
// The self-test in infra/tools/boundaries-selftest.mjs proves every rule fires.

/** @type {import('dependency-cruiser').IConfiguration} */
const config = {
  forbidden: [
    {
      name: 'service-to-other-service',
      comment:
        'A service imports nothing from another service; cross-service calls go through packages/contracts (plan §B1.1).',
      severity: 'error',
      from: { path: '^services/([^/]+)/' },
      to: { path: '^services/', pathNot: '^services/$1/' },
    },
    {
      name: 'service-to-engine',
      comment: 'A service imports nothing from an engine (plan §B1.1).',
      severity: 'error',
      from: { path: '^services/' },
      to: { path: '^engines/' },
    },
    {
      name: 'engine-to-other-engine',
      comment: 'An engine imports nothing from another engine (plan §B1.1).',
      severity: 'error',
      from: { path: '^engines/([^/]+)/' },
      to: { path: '^engines/', pathNot: '^engines/$1/' },
    },
    {
      name: 'engine-to-service',
      comment: 'An engine imports nothing from a service (plan §B1.1).',
      severity: 'error',
      from: { path: '^engines/' },
      to: { path: '^services/' },
    },
    {
      name: 'package-to-non-package',
      comment: 'Shared packages import only other packages.',
      severity: 'error',
      from: { path: '^packages/' },
      to: { path: '^(services|engines|apps|hosts)/' },
    },
    {
      name: 'app-to-other-app',
      comment: 'An app imports nothing from another app.',
      severity: 'error',
      from: { path: '^apps/([^/]+)/' },
      to: { path: '^apps/', pathNot: '^apps/$1/' },
    },
    {
      name: 'app-to-backend',
      comment: 'Apps import only packages; they reach services through their BFF over HTTP.',
      severity: 'error',
      from: { path: '^apps/' },
      to: { path: '^(services|engines|hosts)/' },
    },
    {
      name: 'into-host',
      comment: 'Nothing imports the host; the host imports the modules.',
      severity: 'error',
      from: { path: '^(services|engines|packages|apps)/' },
      to: { path: '^hosts/' },
    },
    {
      name: 'into-app',
      comment: 'Nothing on the server side imports an app.',
      severity: 'error',
      from: { path: '^(services|engines|packages|hosts)/' },
      to: { path: '^apps/' },
    },
    {
      name: 'host-into-module-internals',
      comment: 'The host loads a service or engine through its entry point, never its internals.',
      severity: 'error',
      from: { path: '^hosts/' },
      to: {
        path: '^(services|engines)/[^/]+/(src/(domain|application|infrastructure|api|events)|tests|contracts)/',
      },
    },
    {
      name: 'into-reference',
      comment:
        'Code never reads kalakar-reference/; it uses the copies in the services (CLAUDE.md rule 1).',
      severity: 'error',
      from: {},
      to: { path: '^kalakar-reference/' },
    },
    {
      name: 'unresolvable-import',
      comment: 'An import that cannot be resolved cannot be judged, so it is refused.',
      severity: 'error',
      from: {},
      to: { couldNotResolve: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)(node_modules|dist|build|out|\\.next|coverage)/' },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      // 'kalakar-source' makes a workspace import land on the package's real source folder.
      conditionNames: ['kalakar-source', 'types', 'import', 'node', 'default'],
      mainFields: ['types', 'module', 'main'],
      extensions: ['.ts', '.tsx', '.mts', '.js', '.mjs', '.cjs', '.d.ts'],
    },
  },
};

export default config;

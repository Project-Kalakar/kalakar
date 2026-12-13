// What every staff console's backend shares (the admin console's and the hub's): the session, the
// origin check, the typed routes and the refusals. A console adds its own operations and words.
export { staffBff } from './edge.js';
export { operationsOf, staffCaller, type OperationDefinition, type Route } from './operation.js';
export { accessProblem, codeOf, problem } from './problems.js';
export { clientOf, sessionCookies, sessionRoutes, type ConsoleCookies } from './session.js';

import { forward } from '../../../../../lib/forward';

/** The buyer's sign-in routes (decision 0091), passed on whole; only these paths exist. */
const ROUTES = new Set([
  'GET google/start',
  'GET google/callback',
  'GET google/stand-in',
  'GET google/stand-in/continue',
  'POST refresh',
  'POST sign-out',
]);

interface Context {
  readonly params: Promise<{ path: string[] }>;
}

async function pass(request: Request, { params }: Context): Promise<Response> {
  const path = (await params).path.join('/');
  if (!ROUTES.has(`${request.method} ${path}`)) return new Response(null, { status: 404 });
  return forward(request, `/auth/${path}`);
}

export const GET = pass;
export const POST = pass;

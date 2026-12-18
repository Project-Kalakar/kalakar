import { forward } from '../../../../../lib/forward';

/**
 * The stand-in gateway's page (development and tests only; decisions 0097, 0104), passed on whole:
 * the buyer's choice, and the bank's later word. Where Razorpay is connected the BFF answers these
 * paths not found.
 */
const ROUTES = new Set(['GET stand-in', 'GET stand-in/finish', 'GET stand-in/later']);

interface Context {
  readonly params: Promise<{ path: string[] }>;
}

async function pass(request: Request, { params }: Context): Promise<Response> {
  const path = (await params).path.join('/');
  if (!ROUTES.has(`${request.method} ${path}`)) return new Response(null, { status: 404 });
  return forward(request, `/pay/${path}`);
}

export const GET = pass;

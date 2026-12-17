import { forward } from '../../../../../lib/forward';

/**
 * The stand-in gateway's page (development and tests only; decision 0097), passed on whole. Where
 * Razorpay is connected the BFF answers these paths not found.
 */
const ROUTES = new Set(['GET stand-in', 'GET stand-in/finish']);

interface Context {
  readonly params: Promise<{ path: string[] }>;
}

async function pass(request: Request, { params }: Context): Promise<Response> {
  const path = (await params).path.join('/');
  if (!ROUTES.has(`${request.method} ${path}`)) return new Response(null, { status: 404 });
  return forward(request, `/pay/${path}`);
}

export const GET = pass;

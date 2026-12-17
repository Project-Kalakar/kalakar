import { forward } from '../../../../../lib/forward';

/** The buyer's shop routes (decision 0096), passed on whole; only these paths exist. */
const ROUTES = new Set([
  'GET bag',
  'POST bag/add',
  'POST bag/remove',
  'POST bag/merge',
  'GET guest-bag',
  'POST guest-bag/add',
  'POST guest-bag/remove',
  'GET quote',
  'GET addresses',
  'POST addresses',
  'POST addresses/remove',
  'POST checkout',
  'POST pay',
  'POST pay/abandon',
  'POST return',
  'GET orders',
  'GET order',
]);

interface Context {
  readonly params: Promise<{ path: string[] }>;
}

async function pass(request: Request, { params }: Context): Promise<Response> {
  const path = (await params).path.join('/');
  if (!ROUTES.has(`${request.method} ${path}`)) return new Response(null, { status: 404 });
  return forward(request, `/shop/${path}`);
}

export const GET = pass;
export const POST = pass;

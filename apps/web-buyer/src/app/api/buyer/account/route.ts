import { forward } from '../../../../lib/forward';

/** The signed-in buyer's own name and address (decision 0101): 200, or 401 when signed out. */
export function GET(request: Request): Promise<Response> {
  return forward(request, '/account');
}

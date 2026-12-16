import { forward } from '../../../../lib/forward';

/** Who is signed in: 200 with the buyer, or 401 (decision 0091). */
export function GET(request: Request): Promise<Response> {
  return forward(request, '/session');
}

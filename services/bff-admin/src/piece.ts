import {
  PIECE_DESK,
  type ContractResolver,
  type HoldRulesView,
  type PieceView,
} from '@kalakar/contracts';
import { operation, staffCaller, type Route } from './operation.js';

// Pieces (checklist 1.36): the console's side of SVC-03, in its wire forms.
const iso = (instant: Date): string => instant.toISOString();

const pieceOut = (piece: PieceView) => ({
  ...piece,
  stateChangedAt: iso(piece.stateChangedAt),
  locationChangedAt: iso(piece.locationChangedAt),
  tag: piece.tag === null ? null : { ...piece.tag, printedAt: iso(piece.tag.printedAt) },
  createdAt: iso(piece.createdAt),
});

const holdRulesOut = (view: HoldRulesView) => ({
  inForce: view.inForce === null ? null : { ...view.inForce, since: iso(view.inForce.since) },
  proposable: view.proposable,
});

export function pieceRoutes(contracts: ContractResolver): Route[] {
  const desk = () => contracts.resolve(PIECE_DESK);
  return [
    operation('holdRules', async (_input, _request, caller) => ({
      body: holdRulesOut(await desk().holdRules(staffCaller(caller))),
    })),
    operation('requestHoldRules', async ({ justification }, _request, caller) => {
      const ticket = await desk().requestHoldRules(staffCaller(caller), justification);
      return { body: { requestId: ticket.requestId, expiresAt: iso(ticket.expiresAt) } };
    }),
    operation('activateHoldRules', async ({ approvalId }, _request, caller) => ({
      body: holdRulesOut(await desk().activateHoldRules(staffCaller(caller), approvalId)),
    })),
    operation('createPiece', async (input, _request, caller) => ({
      body: pieceOut(await desk().createPiece(staffCaller(caller), input)),
    })),
    operation('pieces', async ({ artisan }, _request, caller) => ({
      body: (await desk().listPieces(staffCaller(caller), artisan)).map(pieceOut),
    })),
    operation('piece', async ({ piece }, _request, caller) => ({
      body: pieceOut(await desk().viewPiece(staffCaller(caller), piece)),
    })),
    operation('printTag', async (input, _request, caller) => ({
      body: pieceOut(await desk().printTag(staffCaller(caller), input)),
    })),
    operation('reprintTag', async (input, _request, caller) => ({
      body: pieceOut(await desk().reprintTag(staffCaller(caller), input)),
    })),
    operation('tagCodes', async (_input, _request, caller) => {
      const codes = await desk().tagCodes(staffCaller(caller));
      return { body: { reasons: [...codes.reasons], synthetic: codes.synthetic } };
    }),
  ];
}

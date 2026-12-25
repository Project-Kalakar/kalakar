import {
  PROVENANCE_DESK,
  type ContractResolver,
  type GiClaimView,
  type ProvenanceView,
} from '@kalakar/contracts';
import { operation, staffCaller, type Route } from './operation.js';

// Provenance (checklist 1.40–1.44): the console's side of SVC-04, in its wire forms.
const iso = (instant: Date): string => instant.toISOString();

const claimOut = (claim: GiClaimView) => ({
  ...claim,
  decidedAt: claim.decidedAt === null ? null : iso(claim.decidedAt),
  occurredAt: iso(claim.occurredAt),
});

const provenanceOut = (view: ProvenanceView) => ({
  ...view,
  mintedAt: iso(view.mintedAt),
  links: view.links.map((link) => ({
    ...link,
    occurredAt: iso(link.occurredAt),
    recordedAt: iso(link.recordedAt),
  })),
  giClaims: view.giClaims.map(claimOut),
});

export function provenanceRoutes(contracts: ContractResolver): Route[] {
  const desk = () => contracts.resolve(PROVENANCE_DESK);
  return [
    operation('provenance', async (input, _request, caller) => ({
      body: {
        ...provenanceOut(
          await desk().viewProvenance(
            staffCaller(caller),
            'piece' in input ? input.piece : input.verificationRef,
          ),
        ),
        checkedAt: new Date().toISOString(),
      },
    })),
    operation('giRegistrations', async (_input, _request, caller) => ({
      body: [...(await desk().listGiRegistrations(staffCaller(caller)))],
    })),
    operation('recordGiRegistration', async (input, _request, caller) => ({
      body: await desk().recordGiRegistration(staffCaller(caller), input),
    })),
    operation('changeGiRegistration', async (input, _request, caller) => ({
      body: await desk().changeGiRegistration(staffCaller(caller), input),
    })),
    operation('giCodes', async (_input, _request, caller) => {
      const codes = await desk().giCodes(staffCaller(caller));
      return {
        body: {
          bases: [...codes.bases],
          refusals: [...codes.refusals],
          withdrawals: [...codes.withdrawals],
          synthetic: codes.synthetic,
        },
      };
    }),
    operation('claimGi', async (input, _request, caller) => ({
      body: claimOut(await desk().claimGi(staffCaller(caller), input)),
    })),
    operation('decideGiClaim', async (input, _request, caller) => ({
      body: claimOut(await desk().decideGiClaim(staffCaller(caller), input)),
    })),
    operation('withdrawGiClaim', async (input, _request, caller) => ({
      body: claimOut(await desk().withdrawGiClaim(staffCaller(caller), input)),
    })),
    operation('giClaims', async (_input, _request, caller) => ({
      body: (await desk().listGiClaims(staffCaller(caller))).map(claimOut),
    })),
    operation('giClaimsAwaiting', async (_input, _request, caller) => ({
      body: (await desk().listGiClaimsAwaiting(staffCaller(caller))).map(claimOut),
    })),
  ];
}

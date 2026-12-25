import { HUB_DESK, type ContractResolver } from '@kalakar/contracts';
import { operation, staffCaller, type Route } from './operation.js';

// The hub's standards (decisions 0075, 0081): its checklists and its packing specification, written
// by one founder, approved by the other in Approvals, and put in force by the first.
const iso = (instant: Date): string => instant.toISOString();

export function hubRoutes(contracts: ContractResolver): Route[] {
  const desk = () => contracts.resolve(HUB_DESK);
  return [
    operation('hubStandards', async ({ crafts }, _request, caller) => {
      const who = staffCaller(caller);
      const [checklists, packingSpec, drafts] = await Promise.all([
        Promise.all(
          crafts.map(async (craft) => {
            const found = await desk().checklist(who, craft);
            return found === null
              ? []
              : [
                  {
                    craft,
                    version: found.version,
                    versionNo: found.versionNo,
                    since: iso(found.since),
                    body: { items: [...found.body.items], findings: [...found.body.findings] },
                  },
                ];
          }),
        ),
        desk().packingSpec(who),
        desk().standardDrafts(who),
      ]);
      return {
        body: {
          checklists: checklists.flat(),
          packingSpec:
            packingSpec === null
              ? null
              : {
                  version: packingSpec.version,
                  versionNo: packingSpec.versionNo,
                  since: iso(packingSpec.since),
                  body: packingSpec.body,
                },
          drafts: drafts.map((draft) => ({
            draft: draft.draft,
            subjectRef: draft.subjectRef,
            kind: draft.kind,
            craft: draft.craft,
            versionNo: draft.versionNo,
            body:
              'items' in draft.body
                ? { items: [...draft.body.items], findings: [...draft.body.findings] }
                : draft.body,
            writtenBy: draft.writtenBy,
            writtenAt: iso(draft.writtenAt),
          })),
        },
      };
    }),
    operation('writeStandard', async (input, _request, caller) => {
      const ticket = await desk().writeStandard(staffCaller(caller), input);
      return { body: { requestId: ticket.requestId, expiresAt: iso(ticket.expiresAt) } };
    }),
    operation('activateStandard', async (input, _request, caller) => {
      await desk().activateStandard(staffCaller(caller), input);
      return { body: null };
    }),
  ];
}

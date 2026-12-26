import { PRICING_DESK, type ContractResolver } from '@kalakar/contracts';
import { operation, staffCaller, type Route } from './operation.js';

// ENG-03 in the console (decision 0087): the bands in force, a price's range, the crafts' classes.
const iso = (instant: Date): string => instant.toISOString();

export function pricingRoutes(contracts: ContractResolver): Route[] {
  const desk = () => contracts.resolve(PRICING_DESK);
  return [
    operation('pricingBands', async (_input, _request, caller) => {
      const { inForce, drafts } = await desk().bands(staffCaller(caller));
      return {
        body: {
          inForce:
            inForce === null
              ? null
              : {
                  ...inForce,
                  since: iso(inForce.since),
                  bands: [...inForce.bands],
                  floorMinor: inForce.floorMinor.toString(),
                  craftBand: { ...inForce.craftBand },
                },
          drafts: drafts.map((one) => ({
            ...one,
            craftBand: { ...one.craftBand },
            writtenAt: iso(one.writtenAt),
          })),
        },
      };
    }),
    operation('pricingVersions', async (input, _request, caller) => {
      const { items, next, sampleReadOnly } = await desk().versions(staffCaller(caller), input);
      return {
        body: {
          items: items.map((row) => ({
            ...row,
            bands: [...row.bands],
            floorMinor: row.floorMinor.toString(),
            craftBand: { ...row.craftBand },
            writtenAt: iso(row.writtenAt),
            since: row.since ? iso(row.since) : null,
            until: row.until ? iso(row.until) : null,
          })),
          next,
          sampleReadOnly,
        },
      };
    }),
    operation('pricingQuote', async ({ craft, payoutMinor }, _request, caller) => {
      const quote = await desk().quote(staffCaller(caller), {
        craft,
        payoutMinor: BigInt(payoutMinor),
      });
      return {
        body: {
          ...quote,
          minMinor: quote.minMinor.toString(),
          maxMinor: quote.maxMinor.toString(),
          floorMinor: quote.floorMinor.toString(),
        },
      };
    }),
    operation('writePricingBands', async (input, _request, caller) => {
      const ticket = await desk().writeBands(staffCaller(caller), input);
      return { body: { requestId: ticket.requestId, expiresAt: iso(ticket.expiresAt) } };
    }),
    operation('activatePricingBands', async (input, _request, caller) => {
      await desk().activateBands(staffCaller(caller), input);
      return { body: null };
    }),
  ];
}

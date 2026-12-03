import { MEDIA_DESK, type ContractResolver } from '@kalakar/contracts';
import { operation, staffCaller, type Route } from './operation.js';

export function mediaRoutes(contracts: ContractResolver): Route[] {
  const media = () => contracts.resolve(MEDIA_DESK);
  return [
    operation('requestMediaIntake', async (input, _request, caller) => ({
      body: await media().requestIntakeRule(staffCaller(caller), input),
    })),
    operation('publishMediaIntake', async (input, _request, caller) => ({
      body: await media().publishIntakeRule(staffCaller(caller), input),
    })),
    operation('openMediaUpload', async (input, _request, caller) => ({
      body: await media().openUpload(staffCaller(caller), input),
    })),
    operation('confirmMediaUpload', async ({ uploadId }, _request, caller) => ({
      body: await media().confirmUpload(staffCaller(caller), uploadId),
    })),
  ];
}

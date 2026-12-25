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
    operation('videoUpload', async (input, _request, caller) => ({
      body: await media().videoUpload(staffCaller(caller), input),
    })),
    operation('openMediaUpload', async (input, _request, caller) => ({
      body: await media().openUpload(staffCaller(caller), input),
    })),
    operation('confirmMediaUpload', async ({ uploadId }, _request, caller) => ({
      body: await media().confirmUpload(staffCaller(caller), uploadId),
    })),
    operation('mediaReviewQueue', async (_input, _request, caller) => ({
      body: await media().reviewQueue(staffCaller(caller)),
    })),
    operation('viewMediaAsset', async ({ assetRef }, _request, caller) => ({
      body: await media().viewAsset(staffCaller(caller), assetRef),
    })),
    operation('decideMediaAsset', async (input, _request, caller) => ({
      body: await media().decideAsset(staffCaller(caller), input),
    })),
    operation('withdrawMediaAsset', async (input, _request, caller) => ({
      body: await media().withdrawAsset(staffCaller(caller), input),
    })),
    operation('mediaIntakeRule', async (_input, _request, caller) => ({
      body: await media().currentIntakeRule(staffCaller(caller)),
    })),
    operation('myMediaUploads', async (_input, _request, caller) => ({
      body: await media().myUploads(staffCaller(caller)),
    })),
  ];
}

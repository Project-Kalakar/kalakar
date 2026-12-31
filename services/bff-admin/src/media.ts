import {
  MEDIA_DESK,
  REVIEW_VIDEO_PATH,
  reviewVideoQuery,
  type ContractResolver,
} from '@kalakar/contracts';
import { operation, staffCaller, type Route } from './operation.js';

export function mediaRoutes(contracts: ContractResolver): Route[] {
  const media = () => contracts.resolve(MEDIA_DESK);
  return [
    {
      key: 'GET ' + REVIEW_VIDEO_PATH,
      isPublic: false,
      async run(request, caller) {
        const headers = {
          'cache-control': 'private, no-store',
          'cross-origin-resource-policy': 'same-origin',
          'x-content-type-options': 'nosniff',
          'accept-ranges': 'bytes',
        };
        const missing = { status: 404, headers };
        const query = reviewVideoQuery.safeParse(request.query);
        const site = request.browser?.fetchSite;
        if (!query.success || (site !== undefined && site !== 'same-origin')) return missing;
        const result = await media().readReviewVideo(
          staffCaller(caller),
          query.data.ticket,
          request.browser?.range,
        );
        if (!result) return missing;
        const { window, size } = result;
        if (!window)
          return {
            status: 416,
            headers: { ...headers, 'content-range': 'bytes */' + String(size) },
          };
        const { start, end, partial } = window;
        if (result.bytes.byteLength !== end - start + 1) return missing;
        return {
          status: partial ? 206 : 200,
          body: result.bytes,
          headers: {
            ...headers,
            'content-type': 'video/mp4',
            'content-length': String(result.bytes.byteLength),
            ...(partial && {
              'content-range': 'bytes ' + String(start) + '-' + String(end) + '/' + String(size),
            }),
          },
        };
      },
    },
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

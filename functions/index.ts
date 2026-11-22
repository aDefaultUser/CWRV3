import type { PagesFunction, Response as WorkerResponse } from '@cloudflare/workers-types';
import { type RadarPreviewEnv, SCAN_KEY } from '../server/radar-preview-storage';

declare const HTMLRewriter: typeof import('@cloudflare/workers-types').HTMLRewriter;
declare const Response: typeof WorkerResponse;

const CANONICAL = 'https://cwrv3.pytn.lol';
const DEFAULT_HOST = 'cwrv3.pages.dev';

export const onRequest: PagesFunction<RadarPreviewEnv> = async ({ request, next, env }) => {
  const u = new URL(request.url);
  if (u.hostname === DEFAULT_HOST) return Response.redirect(`${CANONICAL}/${u.search}`, 301);

  const [page, scan] = await Promise.all([next(), env.RADAR_PREVIEWS.get(SCAN_KEY)]);
  if (!scan) return page;
  const image = `${CANONICAL}/radar-preview/${scan}.gif`;
  return new HTMLRewriter().on('head', {
    element(head) {
      head.append(`
    <meta property="og:image" content="${image}" />
    <meta property="og:image:type" content="image/gif" />
    <meta property="og:image:width" content="1200" />
    <meta property="og:image:height" content="630" />
    <meta property="og:image:alt" content="National base reflectivity over the contiguous United States on CWRV3’s 3D globe" />
    <meta name="twitter:image" content="${image}" />
`, { html: true });
    },
  }).transform(page);
};

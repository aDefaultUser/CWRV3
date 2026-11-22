import type { PagesFunction, Response as WorkerResponse } from '@cloudflare/workers-types';
import { imageKey, type RadarPreviewEnv } from '../../server/radar-preview-storage';

declare const Response: typeof WorkerResponse;

export const onRequestGet: PagesFunction<RadarPreviewEnv, 'file'> = async ({ env, params }) => {
  const filename = typeof params.file === 'string' && /^(\d{13})\.gif$/.exec(params.file);
  const image = filename && await env.RADAR_PREVIEWS.get(imageKey(filename[1]), 'arrayBuffer');
  if (!image) return new Response('Radar preview not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  return new Response(image, { headers: { 'content-type': 'image/gif', 'cache-control': 'public, max-age=604800, immutable' } });
};

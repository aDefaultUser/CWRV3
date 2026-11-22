import type { PagesFunction, Response as WorkerResponse } from '@cloudflare/workers-types';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { imageKey, SCAN_KEY, type RadarPreviewEnv } from '../../server/radar-preview-storage';

declare const Response: typeof WorkerResponse;

const ISSUER = 'https://token.actions.githubusercontent.com';
const AUDIENCE = 'https://cwrv3.pytn.lol/radar-preview';
const SIGNING_KEYS = createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks`));
const RETENTION_SECONDS = 7 * 86400;

export const onRequestPost: PagesFunction<RadarPreviewEnv> = async ({ request, env }) => {
  const auth = request.headers.get('authorization');
  if (!auth?.startsWith('Bearer ')) return new Response('GitHub workflow identity required', { status: 401 });
  try {
    const { payload } = await jwtVerify(auth.slice(7), SIGNING_KEYS, {
      issuer: ISSUER, audience: AUDIENCE, algorithms: ['RS256'], requiredClaims: ['exp', 'iat'],
    });
    if (payload.repository_id !== '1458699918' || payload.workflow_ref !== 'aDefaultUser/CWRV3/.github/workflows/radar-preview.yml@refs/heads/main') {
      return new Response('Workflow is not authorized', { status: 403 });
    }
  } catch {
    return new Response('Invalid workflow identity', { status: 403 });
  }

  const scan = request.headers.get('x-radar-scan');
  if (!scan || !/^\d{13}$/.test(scan) || Math.abs(Date.now() - Number(scan)) > 25 * 60_000) {
    return new Response('A recent UTC scan timestamp is required', { status: 400 });
  }
  const size = Number(request.headers.get('content-length'));
  if (request.headers.get('content-type') !== 'image/gif' || size < 13 || size > 8 * 1024 * 1024) {
    return new Response('A GIF under 8 MiB is required', { status: 400 });
  }
  const gif = await request.arrayBuffer();
  const view = new DataView(gif);
  if (gif.byteLength !== size || view.getUint32(0) !== 0x47494638 || view.getUint16(6, true) !== 1200 || view.getUint16(8, true) !== 630) {
    return new Response('Invalid GIF or dimensions', { status: 400 });
  }

  const latest = await env.RADAR_PREVIEWS.get(SCAN_KEY);
  if (!latest || Number(scan) > Number(latest)) {
    await env.RADAR_PREVIEWS.put(imageKey(scan), gif, { expirationTtl: RETENTION_SECONDS });
    await env.RADAR_PREVIEWS.put(SCAN_KEY, scan, { expirationTtl: RETENTION_SECONDS });
  }
  return new Response(null, { status: 204 });
};

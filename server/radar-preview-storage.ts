import type { KVNamespace } from '@cloudflare/workers-types';

export interface RadarPreviewEnv { RADAR_PREVIEWS: KVNamespace }
export const SCAN_KEY = 'latest-globe-scan';
export const imageKey = (scan: string) => `globe:${scan}`;

import type { NextConfig } from 'next';
import path from 'node:path';

const nextConfig: NextConfig = {
  distDir: process.env.SANMAO_QA_DIST_DIR || '.next',
  allowedDevOrigins: ['127.0.0.1'],
  reactStrictMode: true,
  serverExternalPackages: ['@anthropic-ai/claude-agent-sdk', '@huggingface/transformers', '@microsoft/mxc-sdk', 'puppeteer-core', 'ffmpeg-static', 'sharp'],
  outputFileTracingRoot: path.resolve(process.cwd()),
  outputFileTracingIncludes: {
    '/api/ps2ae': ['./lib/ps2ae/scripts/*'],
    '/api/canvas/video-trim': ['./node_modules/ffmpeg-static/ffmpeg*'],
    '/api/canvas/video-depth/probe': ['./node_modules/ffmpeg-static/ffmpeg*'],
    '/api/canvas/video-depth/encode': ['./node_modules/ffmpeg-static/ffmpeg*'],
  },
  headers: async () => [
    {
      source: '/',
      headers: [{ key: 'Cache-Control', value: 'no-store, max-age=0, must-revalidate' }],
    },
    {
      source: '/canvas',
      headers: [{ key: 'Cache-Control', value: 'no-store, max-age=0, must-revalidate' }],
    },
  ],
};

export default nextConfig;

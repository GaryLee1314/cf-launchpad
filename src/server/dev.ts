/**
 * 本地开发预览启动壳（仅用于本地 npm run dev，不会被打包进 Cloudflare Workers）
 */
import fs from 'node:fs';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { apiApp } from './app.ts';

const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 8787);

const devApp = new Hono();
devApp.route('/', apiApp);

const clientDist = path.resolve(process.cwd(), 'dist', 'client');
if (fs.existsSync(path.join(clientDist, 'index.html'))) {
  devApp.use('/*', serveStatic({ root: './dist/client' }));
  devApp.get('*', serveStatic({ path: './dist/client/index.html' }));
}

serve(
  {
    fetch: devApp.fetch,
    hostname: host,
    port,
  },
  (info) => {
    console.log(`Aurora Launchpad 无状态 API 开发服务已启动：http://${info.address}:${info.port}`);
  }
);

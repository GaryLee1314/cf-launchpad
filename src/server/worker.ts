/**
 * Cloudflare Workers（with Static Assets）官方边缘运行时入口
 */
import { Hono } from 'hono';
import { apiApp } from './app.ts';

interface WorkerBindings {
  ASSETS: Fetcher;
  ALLOWED_ORIGINS?: string;
}

const workerApp = new Hono<{ Bindings: WorkerBindings }>();

// API 请求交由 Hono 无状态路由器处理
workerApp.route('/', apiApp);

// 其余路径交由 Cloudflare Static Assets 托管前端页面
workerApp.all('*', async (c) => {
  if (c.env?.ASSETS) {
    return await c.env.ASSETS.fetch(c.req.raw);
  }
  return c.text('Static Assets binding missing', 404);
});

export default workerApp;

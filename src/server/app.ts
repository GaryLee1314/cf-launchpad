/**
 * Hono 无状态云端 API 路由（100% Web 标准，完全兼容 Cloudflare Workers）
 * 服务端不持久化任何用户 Token 或台账，凭证随单次请求在内存中转后即丢弃。
 */
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { CloudDeployRequest } from '../shared/types.ts';
import { verifyCloudflareToken } from './cloudflare.ts';
import { executeCloudDeployStream } from './deployer.ts';
import { detectGithubProjectFromFiles } from './detector.ts';
import {
  fetchGithubRepoInspectionData,
  fetchLatestGithubWorkflowRun,
  listGithubRepos,
  parseGithubRepoInput,
  verifyGithubToken,
} from './github.ts';
import {
  assertSafeBranchName,
  createRateLimitMiddleware,
  createSecurityMiddleware,
} from './security.ts';

export const apiApp = new Hono();

// 应用同源防护、CSRF 阻断、安全响应头与限流
apiApp.use('/api/*', createSecurityMiddleware());
apiApp.use('/api/*', createRateLimitMiddleware(50, 60_000));

/** 全局异常拦截 */
apiApp.onError((err, c) => {
  const rawStatus =
    'status' in err && typeof (err as unknown as { status?: unknown }).status === 'number'
      ? (err as unknown as { status: number }).status
      : 400;
  return c.json(
    {
      ok: false,
      error: err.message || '请求处理失败',
    },
    rawStatus >= 400 && rawStatus < 600 ? (rawStatus as 400) : 500
  );
});

/** 服务健康检查 */
apiApp.get('/api/health', (c) => {
  return c.json({ ok: true, mode: 'cloud-stateless' });
});

/** 校验 Cloudflare API Token 并返回账户与托管域名（不持久化） */
apiApp.post('/api/profiles/verify-cf', async (c) => {
  const body = (await c.req.json()) as { token?: string };
  if (!body.token?.trim()) {
    return c.json({ ok: false, error: '请填写 Cloudflare API Token' }, 400);
  }
  const verified = await verifyCloudflareToken(body.token);
  return c.json({
    ok: true,
    accounts: verified.accounts,
    zones: verified.zones,
  });
});

/** 校验 GitHub Token 并返回用户信息（不持久化） */
apiApp.post('/api/profiles/verify-github', async (c) => {
  const body = (await c.req.json()) as { token?: string };
  if (!body.token?.trim()) {
    return c.json({ ok: false, error: '请填写 GitHub Personal Access Token' }, 400);
  }
  const user = await verifyGithubToken(body.token);
  return c.json({ ok: true, user });
});

/** 使用请求中提供的 GitHub Token 拉取用户仓库列表 */
apiApp.post('/api/github/repos', async (c) => {
  const body = (await c.req.json()) as { githubToken?: string };
  if (!body.githubToken?.trim()) {
    return c.json({ ok: false, error: '缺少 GitHub Token' }, 400);
  }
  const repos = await listGithubRepos(body.githubToken);
  return c.json({ ok: true, repos });
});

/** 智能探测云端 GitHub 仓库 */
apiApp.post('/api/detect/github', async (c) => {
  const body = (await c.req.json()) as {
    repo?: string;
    branch?: string;
    githubToken?: string;
  };
  const { owner, repo } = parseGithubRepoInput(body.repo || '');
  const branch = body.branch?.trim() ? assertSafeBranchName(body.branch) : undefined;

  const inspected = await fetchGithubRepoInspectionData({
    owner,
    repo,
    branch,
    token: body.githubToken || null,
  });

  const manifest = detectGithubProjectFromFiles({
    owner,
    repo,
    branch: inspected.selectedBranch,
    fileNames: inspected.fileNames,
    filesContent: inspected.filesContent,
  });

  return c.json({
    ok: true,
    manifest,
    branches: inspected.branches,
    isPrivate: inspected.isPrivate,
  });
});

/** 查询 GitHub Actions 最新运行状态 */
apiApp.post('/api/github/workflow-run', async (c) => {
  const body = (await c.req.json()) as { repo?: string; githubToken?: string };
  const { owner, repo } = parseGithubRepoInput(body.repo || '');
  const run = await fetchLatestGithubWorkflowRun({
    owner,
    repo,
    token: body.githubToken || null,
  });
  return c.json({ ok: true, run });
});

/** 无状态单次流式部署（直接返回 SSE 事件流，不依赖跨请求内存状态） */
apiApp.post('/api/deploy', async (c) => {
  const body = (await c.req.json()) as CloudDeployRequest;
  return streamSSE(c, async (stream) => {
    await executeCloudDeployStream(body, async (ev) => {
      await stream.writeSSE({
        event: 'log',
        data: JSON.stringify(ev),
      });
    });
  });
});

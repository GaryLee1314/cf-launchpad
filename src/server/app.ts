/**
 * Hono 无状态云端 API 路由（100% Web 标准，完全兼容 Cloudflare Workers）
 * 服务端不持久化任何用户 Token 或台账，凭证随单次请求在内存中转后即丢弃。
 */
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { CloudDeployRequest } from '../shared/types.ts';
import { verifyCloudflareToken, deleteCloudflareProject } from './cloudflare.ts';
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
  assertSafePublicHttpsUrl,
  assertValidProjectName,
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
    capabilities: verified.capabilities,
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

/** 探测线上站点 HTTPS 与域名是否已生效可访问 */
apiApp.post('/api/check-url', async (c) => {
  const body = (await c.req.json()) as { url?: string };
  if (!body.url?.trim()) {
    return c.json({ ok: false, error: '缺少检测 URL' }, 400);
  }
  const safeUrl = assertSafePublicHttpsUrl(body.url);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetch(safeUrl, {
      method: 'HEAD',
      redirect: 'manual',
      signal: controller.signal,
    });
    // Cloudflare Error 522/523/525/526/530 或 1016 DNS 未生效视作尚未就绪
    const ready = resp.status > 0 && resp.status < 520;
    return c.json({ ok: true, ready, status: resp.status });
  } catch (err) {
    return c.json({
      ok: true,
      ready: false,
      status: 0,
      detail: err instanceof Error ? err.message : '尚未连通',
    });
  } finally {
    clearTimeout(timer);
  }
});

/** 彻底删除 Cloudflare 线上 Pages / Workers 项目 */
apiApp.post('/api/projects/delete', async (c) => {
  const body = (await c.req.json()) as {
    cfToken?: string;
    cfAccountId?: string;
    projectName?: string;
    target?: 'pages' | 'workers';
  };
  if (!body.cfToken?.trim() || !body.cfAccountId?.trim() || !body.projectName?.trim()) {
    return c.json({ ok: false, error: '缺少账号凭证或项目名称' }, 400);
  }
  const safeName = assertValidProjectName(body.projectName);
  const target = body.target === 'workers' ? 'workers' : 'pages';
  const res = await deleteCloudflareProject({
    token: body.cfToken,
    accountId: body.cfAccountId.trim(),
    projectName: safeName,
    target,
  });
  return c.json({ ok: true, ...res });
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

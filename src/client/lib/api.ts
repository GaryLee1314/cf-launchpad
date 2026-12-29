/**
 * 前端无状态 API 客户端与 POST SSE 流式部署读取器
 */
import type {
  CfAccountInfo,
  CfTokenCapabilities,
  CfZoneInfo,
  CloudDeployRequest,
  DeployLogEvent,
  GithubRepoSummary,
  GithubWorkflowRunStatus,
  ProjectManifest,
} from '../../shared/types.ts';

/** 构造 Cloudflare 官方 API Token 一键预填创建链接 */
export function buildCloudflarePrefilledTokenUrl(): string {
  const permissions = [
    { key: 'account_settings', type: 'read' },
    { key: 'page', type: 'edit' },
    { key: 'workers_scripts', type: 'edit' },
    { key: 'workers_routes', type: 'edit' },
    { key: 'workers_kv_storage', type: 'edit' },
    { key: 'd1', type: 'edit' },
    { key: 'workers_r2', type: 'edit' },
    { key: 'zone', type: 'edit' },
    { key: 'dns', type: 'edit' },
  ];
  const params = new URLSearchParams({
    permissionGroupKeys: JSON.stringify(permissions),
    accountId: '*',
    zoneId: 'all',
    name: 'AuroraLaunchpad',
  });
  return `https://dash.cloudflare.com/profile/api-tokens?${params.toString()}`;
}

/** 构造 GitHub Classic PAT 预填权限链接 */
export function buildGithubPrefilledTokenUrl(): string {
  const params = new URLSearchParams({
    description: 'Aurora Launchpad Cloud Deployer',
    scopes: 'repo,workflow',
  });
  return `https://github.com/settings/tokens/new?${params.toString()}`;
}

/** 判断当前界面是否为英文模式（默认中文） */
function isEnglishLocale(): boolean {
  try {
    return localStorage.getItem('cf_launchpad_lang_v1') === 'en';
  } catch {
    return false;
  }
}

/** 通用 JSON POST 请求封装 */
async function postJson<T>(url: string, body: unknown): Promise<T> {
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await resp.json().catch(() => null)) as
    | ({ ok: true } & T)
    | { ok: false; error?: string }
    | null;

  if (!resp.ok || !data || !data.ok) {
    const fallback = isEnglishLocale()
      ? `Request failed (HTTP ${resp.status})`
      : `请求失败 (HTTP ${resp.status})`;
    const errMsg = (data && 'error' in data && data.error) || fallback;
    throw new Error(errMsg);
  }
  return data;
}

/** 校验 Cloudflare API Token */
export function verifyCfTokenApi(token: string): Promise<{
  accounts: CfAccountInfo[];
  zones: CfZoneInfo[];
  capabilities: CfTokenCapabilities;
}> {
  return postJson('/api/profiles/verify-cf', { token });
}

/** 探测线上站点 URL 是否已正式生效可访问 */
export function checkPublicUrlReadyApi(url: string): Promise<{
  ready: boolean;
  status: number;
  detail?: string;
}> {
  return postJson('/api/check-url', { url });
}

/** 从 Cloudflare 删除线上 Pages 项目或 Worker 服务 */
export function deleteCloudflareProjectApi(payload: {
  cfToken: string;
  cfAccountId: string;
  projectName: string;
  target: 'pages' | 'workers';
}): Promise<{ deletedRemote: boolean; message: string }> {
  return postJson('/api/projects/delete', payload);
}

/** 校验 GitHub Token */
export function verifyGithubTokenApi(token: string): Promise<{
  user: { username: string; name?: string; avatarUrl?: string };
}> {
  return postJson('/api/profiles/verify-github', { token });
}

/** 拉取当前 GitHub 用户仓库列表 */
export function fetchGithubReposApi(
  githubToken: string
): Promise<{ repos: GithubRepoSummary[] }> {
  return postJson('/api/github/repos', { githubToken });
}

/** 智能探测云端 GitHub 仓库 */
export function detectGithubProjectApi(payload: {
  repo: string;
  branch?: string;
  githubToken?: string;
}): Promise<{ manifest: ProjectManifest; branches: string[]; isPrivate: boolean }> {
  return postJson('/api/detect/github', payload);
}

/** 查询仓库最近一次 GitHub Actions 运行状态 */
export function fetchLatestWorkflowRunApi(payload: {
  repo: string;
  githubToken?: string;
}): Promise<{ run: GithubWorkflowRunStatus | null }> {
  return postJson('/api/github/workflow-run', payload);
}

/**
 * 通过 POST 请求发起无状态 SSE 流式部署
 * 使用 POST Body 传递凭证避免 Token 出现在 URL 查询参数中。
 */
export async function streamCloudDeployApi(
  payload: CloudDeployRequest,
  onEvent: (ev: DeployLogEvent) => void,
  signal?: AbortSignal
): Promise<void> {
  const resp = await fetch('/api/deploy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal,
  });

  if (!resp.ok) {
    const text = await resp.text();
    let msg = isEnglishLocale()
      ? `Deployment request failed (HTTP ${resp.status})`
      : `部署请求失败 (HTTP ${resp.status})`;
    try {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed.error) msg = parsed.error;
    } catch {
      // 忽略非 JSON 错误体
    }
    throw new Error(msg);
  }

  const reader = resp.body?.getReader();
  if (!reader) {
    throw new Error(
      isEnglishLocale()
        ? 'Browser does not support streaming deployment responses'
        : '浏览器不支持流式读取部署响应'
    );
  }

  const decoder = new TextDecoder();
  let buffer = '';
  let receivedDone = false;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() || '';

    for (const frame of frames) {
      const dataLines = frame
        .split(/\r?\n/)
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trimStart());
      if (dataLines.length === 0) continue;
      const jsonStr = dataLines.join('\n');
      try {
        const ev = JSON.parse(jsonStr) as DeployLogEvent;
        if (ev.done) receivedDone = true;
        onEvent(ev);
      } catch {
        // 忽略无效帧
      }
    }
  }

  if (!receivedDone) {
    throw new Error(
      isEnglishLocale()
        ? 'Deployment stream closed unexpectedly before completion; check target dashboard'
        : '部署流连接在完成前意外关闭，请检查目标平台后台状态'
    );
  }
}

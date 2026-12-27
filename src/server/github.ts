/**
 * GitHub REST API v3 纯 Web 标准集成模块（完全兼容 Cloudflare Workers）
 * 支持解析仓库信息、读取文件树、拉取纯静态资产、提交工作流、加密写入 Actions Secrets 与查询运行状态。
 */
import { blake2b } from '@noble/hashes/blake2.js';
import nacl from 'tweetnacl';
import type { GithubRepoSummary, GithubWorkflowRunStatus } from '../shared/types.ts';
import {
  decodeBase64ToBytes,
  decodeBase64Utf8,
  encodeBase64Bytes,
  encodeBase64Utf8,
} from './security.ts';

const GITHUB_API = 'https://api.github.com';

export class GithubApiError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'GithubApiError';
    this.status = status;
  }
}

/** 构造 GitHub API 请求头 */
function buildHeaders(token?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'Aurora-Launchpad/2.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };
  if (token && token.trim()) {
    headers.Authorization = `Bearer ${token.trim()}`;
  }
  return headers;
}

/** 统一封装 GitHub API 请求 */
async function ghFetch<T>(
  path: string,
  token?: string | null,
  init: RequestInit = {}
): Promise<T> {
  const headers = {
    ...buildHeaders(token),
    ...(init.headers as Record<string, string> | undefined),
  };
  if (init.body && typeof init.body === 'string' && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const resp = await fetch(`${GITHUB_API}${path}`, { ...init, headers });
  const text = await resp.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : null;
  } catch {
    json = null;
  }

  if (!resp.ok) {
    const msg =
      (json?.message as string | undefined) || `GitHub API 请求失败 (HTTP ${resp.status})`;
    if (resp.status === 401) {
      throw new GithubApiError('GitHub Token 无效或已过期', 401);
    }
    if (resp.status === 404) {
      throw new GithubApiError('未找到该 GitHub 仓库或无访问权限（私有仓库请先配置 GitHub Token）', 404);
    }
    if (resp.status === 403 && msg.toLowerCase().includes('rate limit')) {
      throw new GithubApiError('GitHub 匿名请求频率已达上限，请配置 GitHub Token 后重试', 403);
    }
    throw new GithubApiError(msg, resp.status);
  }

  return json as T;
}

/** 解析 GitHub 仓库地址或 owner/repo */
export function parseGithubRepoInput(raw: string): { owner: string; repo: string } {
  const trimmed = raw.trim().replace(/\/+$/, '').replace(/\.git$/i, '');
  if (!trimmed) {
    throw new GithubApiError('请输入有效的 GitHub 仓库地址或 owner/repo');
  }
  const urlMatch = trimmed.match(/^https?:\/\/github\.com\/([^/\s]+)\/([^/\s]+)/i);
  if (urlMatch) {
    return { owner: urlMatch[1], repo: urlMatch[2] };
  }
  const sshMatch = trimmed.match(/^git@github\.com:([^/\s]+)\/([^/\s]+)/i);
  if (sshMatch) {
    return { owner: sshMatch[1], repo: sshMatch[2] };
  }
  const shortMatch = trimmed.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  if (shortMatch) {
    return { owner: shortMatch[1], repo: shortMatch[2] };
  }
  throw new GithubApiError('无法识别的 GitHub 仓库格式，请输入 owner/repo 或完整 URL');
}

/** 校验 GitHub Token 并获取用户信息 */
export async function verifyGithubToken(token: string): Promise<{
  username: string;
  name?: string;
  avatarUrl?: string;
}> {
  const user = await ghFetch<{
    login: string;
    name?: string;
    avatar_url?: string;
  }>('/user', token);
  return {
    username: user.login,
    name: user.name || undefined,
    avatarUrl: user.avatar_url || undefined,
  };
}

/** 列出当前登录用户的 GitHub 仓库列表 */
export async function listGithubRepos(token: string): Promise<GithubRepoSummary[]> {
  const repos = await ghFetch<
    Array<{
      name: string;
      full_name: string;
      private: boolean;
      default_branch: string;
      description?: string;
      updated_at: string;
      owner: { login: string };
    }>
  >('/user/repos?sort=updated&per_page=80&affiliation=owner,collaborator', token);

  return (repos || []).map((r) => ({
    fullName: r.full_name,
    name: r.name,
    owner: r.owner.login,
    private: r.private,
    defaultBranch: r.default_branch || 'main',
    description: r.description || undefined,
    updatedAt: r.updated_at,
  }));
}

/** 获取指定仓库分支列表与根目录配置文件，用于智能探测 */
export async function fetchGithubRepoInspectionData(params: {
  owner: string;
  repo: string;
  branch?: string;
  token?: string | null;
}): Promise<{
  defaultBranch: string;
  selectedBranch: string;
  branches: string[];
  isPrivate: boolean;
  fileNames: string[];
  filesContent: Record<string, string>;
}> {
  const repoInfo = await ghFetch<{
    default_branch: string;
    private: boolean;
  }>(`/repos/${params.owner}/${params.repo}`, params.token);

  const defaultBranch = repoInfo.default_branch || 'main';
  const selectedBranch = params.branch?.trim() || defaultBranch;

  const branchesResp = await ghFetch<Array<{ name: string }>>(
    `/repos/${params.owner}/${params.repo}/branches?per_page=30`,
    params.token
  );
  const branches = (branchesResp || []).map((b) => b.name);

  const contentsResp = await ghFetch<Array<{ name: string; type: string }>>(
    `/repos/${params.owner}/${params.repo}/contents?ref=${encodeURIComponent(selectedBranch)}`,
    params.token
  );
  const fileNames = (contentsResp || []).map((item) => item.name);

  const targetFiles = [
    'package.json',
    'wrangler.jsonc',
    'wrangler.json',
    'wrangler.toml',
    '.env.example',
    '.dev.vars.example',
  ].filter((f) => fileNames.includes(f));

  const filesContent: Record<string, string> = {};
  await Promise.all(
    targetFiles.map(async (fileName) => {
      try {
        const fileData = await ghFetch<{ content?: string; encoding?: string }>(
          `/repos/${params.owner}/${params.repo}/contents/${encodeURIComponent(fileName)}?ref=${encodeURIComponent(selectedBranch)}`,
          params.token
        );
        if (fileData.content && fileData.encoding === 'base64') {
          filesContent[fileName] = decodeBase64Utf8(fileData.content);
        }
      } catch {
        // 忽略单个文件读取失败
      }
    })
  );

  return {
    defaultBranch,
    selectedBranch,
    branches,
    isPrivate: repoInfo.private,
    fileNames,
    filesContent,
  };
}

/** 读取 GitHub 仓库中指定文本文件内容（用于获取 schema.sql 等） */
export async function fetchGithubTextFile(params: {
  owner: string;
  repo: string;
  branch: string;
  filePath: string;
  token?: string | null;
}): Promise<string | null> {
  try {
    const encodedPath = params.filePath
      .split('/')
      .map(encodeURIComponent)
      .join('/');
    const fileData = await ghFetch<{ content?: string; encoding?: string }>(
      `/repos/${params.owner}/${params.repo}/contents/${encodedPath}?ref=${encodeURIComponent(params.branch)}`,
      params.token
    );
    if (fileData.content && fileData.encoding === 'base64') {
      return decodeBase64Utf8(fileData.content);
    }
    return null;
  } catch {
    return null;
  }
}

/** 内存中的静态文件项 */
export interface GithubStaticFile {
  relPath: string;
  bytes: Uint8Array;
}

/**
 * 从 GitHub 仓库递归拉取指定目录下的所有静态文件（用于纯静态/已构建产物直接上云）
 * 为适应 Cloudflare Workers 内存与执行配额，限制最多 120 个文件且总大小不超过 18MB。
 */
export async function fetchGithubStaticDirectoryFiles(params: {
  owner: string;
  repo: string;
  branch: string;
  targetDir: string;
  token?: string | null;
  onProgress?: (msg: string) => void;
}): Promise<GithubStaticFile[]> {
  const treeResp = await ghFetch<{
    truncated?: boolean;
    tree: Array<{ path: string; type: string; sha: string; size?: number }>;
  }>(
    `/repos/${params.owner}/${params.repo}/git/trees/${encodeURIComponent(params.branch)}?recursive=1`,
    params.token
  );

  if (treeResp.truncated) {
    throw new GithubApiError('目标仓库文件树过大，请选择「自动注入 GitHub Actions」模式部署');
  }

  const cleanDir = params.targetDir.replace(/^\/+|\/+$/g, '');
  const prefix = cleanDir && cleanDir !== '.' ? `${cleanDir}/` : '';

  const blobs = treeResp.tree.filter((node) => {
    if (node.type !== 'blob') return false;
    if (prefix && !node.path.startsWith(prefix)) return false;
    const rel = prefix ? node.path.slice(prefix.length) : node.path;
    const segments = rel.split('/');
    // 跳过隐藏目录、依赖目录及本地环境文件
    if (
      segments.some(
        (s) =>
          s === '.git' ||
          s === 'node_modules' ||
          s === '.github' ||
          s === '.wrangler' ||
          s.startsWith('.env') ||
          s === '.dev.vars'
      )
    ) {
      return false;
    }
    return true;
  });

  if (blobs.length === 0) {
    throw new GithubApiError(`仓库分支 ${params.branch} 的「${params.targetDir || '.'}」目录下没有可上传文件`);
  }
  if (blobs.length > 120) {
    throw new GithubApiError(
      `静态文件数量 (${blobs.length}) 超过在线直传上限 (120)，请使用「自动注入 GitHub Actions」模式部署`
    );
  }

  const totalSize = blobs.reduce((sum, b) => sum + (b.size || 0), 0);
  if (totalSize > 18 * 1024 * 1024) {
    throw new GithubApiError(
      `静态资源总大小 (${(totalSize / 1024 / 1024).toFixed(1)} MB) 超过 Worker 内存直传限制 (18 MB)，请改用「自动注入 GitHub Actions」`
    );
  }

  params.onProgress?.(`正在从 GitHub 拉取 ${blobs.length} 个文件...`);

  // 并发 6 路拉取 Blob 内容
  const results: GithubStaticFile[] = [];
  const concurrency = 6;
  for (let i = 0; i < blobs.length; i += concurrency) {
    const chunk = blobs.slice(i, i + concurrency);
    const loaded = await Promise.all(
      chunk.map(async (item) => {
        const rel = prefix ? item.path.slice(prefix.length) : item.path;
        const blobData = await ghFetch<{ content: string; encoding: string }>(
          `/repos/${params.owner}/${params.repo}/git/blobs/${item.sha}`,
          params.token
        );
        const bytes = decodeBase64ToBytes(blobData.content || '');
        return { relPath: rel, bytes };
      })
    );
    results.push(...loaded);
  }

  return results;
}

/** 向 GitHub 仓库创建或更新文件 */
export async function upsertGithubRepoFile(params: {
  token: string;
  owner: string;
  repo: string;
  branch: string;
  filePath: string;
  content: string;
  commitMessage: string;
}): Promise<void> {
  const apiPath = `/repos/${params.owner}/${params.repo}/contents/${params.filePath
    .split('/')
    .map(encodeURIComponent)
    .join('/')}`;

  let existingSha: string | undefined;
  try {
    const existing = await ghFetch<{ sha?: string }>(
      `${apiPath}?ref=${encodeURIComponent(params.branch)}`,
      params.token
    );
    existingSha = existing?.sha;
  } catch (err) {
    if (!(err instanceof GithubApiError && err.status === 404)) {
      throw err;
    }
  }

  await ghFetch<unknown>(apiPath, params.token, {
    method: 'PUT',
    body: JSON.stringify({
      message: params.commitMessage,
      content: encodeBase64Utf8(params.content),
      branch: params.branch,
      ...(existingSha ? { sha: existingSha } : {}),
    }),
  });
}

/**
 * 纯 Web 标准实现 libsodium crypto_box_seal（X25519 + BLAKE2b nonce + XSalsa20-Poly1305）
 * 用于加密写入 GitHub Actions Secrets。
 */
function sealSecretForGithub(secretValue: string, base64PublicKey: string): string {
  const recipientPubKey = decodeBase64ToBytes(base64PublicKey);
  const ephemeral = nacl.box.keyPair();
  const nonceInput = new Uint8Array(ephemeral.publicKey.length + recipientPubKey.length);
  nonceInput.set(ephemeral.publicKey, 0);
  nonceInput.set(recipientPubKey, ephemeral.publicKey.length);
  const nonce = blake2b(nonceInput, { dkLen: 24 });

  const messageBytes = new TextEncoder().encode(secretValue);
  const cipherText = nacl.box(messageBytes, nonce, recipientPubKey, ephemeral.secretKey);

  const sealed = new Uint8Array(ephemeral.publicKey.length + cipherText.length);
  sealed.set(ephemeral.publicKey, 0);
  sealed.set(cipherText, ephemeral.publicKey.length);
  return encodeBase64Bytes(sealed);
}

/** 向 GitHub 仓库写入加密的 Actions Secret */
export async function upsertGithubRepoSecret(params: {
  token: string;
  owner: string;
  repo: string;
  secretName: string;
  secretValue: string;
}): Promise<void> {
  const pubKeyResp = await ghFetch<{ key_id: string; key: string }>(
    `/repos/${params.owner}/${params.repo}/actions/secrets/public-key`,
    params.token
  );
  const encryptedValue = sealSecretForGithub(params.secretValue, pubKeyResp.key);

  await ghFetch<unknown>(
    `/repos/${params.owner}/${params.repo}/actions/secrets/${encodeURIComponent(params.secretName)}`,
    params.token,
    {
      method: 'PUT',
      body: JSON.stringify({
        encrypted_value: encryptedValue,
        key_id: pubKeyResp.key_id,
      }),
    }
  );
}

/** 获取仓库最近一次 GitHub Actions 工作流运行状态 */
export async function fetchLatestGithubWorkflowRun(params: {
  owner: string;
  repo: string;
  token?: string | null;
}): Promise<GithubWorkflowRunStatus | null> {
  const resp = await ghFetch<{
    workflow_runs: Array<{
      id: number;
      status: string;
      conclusion: string | null;
      html_url: string;
      created_at: string;
      updated_at: string;
    }>;
  }>(`/repos/${params.owner}/${params.repo}/actions/runs?per_page=1`, params.token);

  const latest = resp.workflow_runs?.[0];
  if (!latest) return null;

  let failedStep: string | undefined;
  let errorTail: string | undefined;

  if (latest.status === 'completed' && latest.conclusion === 'failure') {
    try {
      const jobsResp = await ghFetch<{
        jobs: Array<{
          id: number;
          conclusion: string | null;
          steps?: Array<{ name: string; conclusion: string | null }>;
        }>;
      }>(`/repos/${params.owner}/${params.repo}/actions/runs/${latest.id}/jobs`, params.token);

      const failedJob = jobsResp.jobs?.find((j) => j.conclusion === 'failure') || jobsResp.jobs?.[0];
      const badStep = failedJob?.steps?.find((s) => s.conclusion === 'failure');
      if (badStep) failedStep = badStep.name;

      // 若已提供 GitHub Token，尝试拉取失败 Job 的尾部报错日志
      if (failedJob && params.token) {
        const logResp = await fetch(
          `${GITHUB_API}/repos/${params.owner}/${params.repo}/actions/jobs/${failedJob.id}/logs`,
          { headers: buildHeaders(params.token) }
        );
        if (logResp.ok) {
          const rawLog = await logResp.text();
          const lines = rawLog
            .split(/\r?\n/)
            .map((l) =>
              l
                .replace(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z\s+/, '')
                .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '')
                .trim()
            )
            .filter(Boolean);
          const errorLines = lines.filter(
            (l) =>
              l.includes('[ERROR]') ||
              l.includes('✘') ||
              l.includes('Error:') ||
              l.includes('ERROR:') ||
              l.includes('Authentication error') ||
              l.includes('code:')
          );
          const chosen = errorLines.length > 0 ? errorLines.slice(-8) : lines.slice(-12);
          if (chosen.length > 0) {
            errorTail = chosen.join('\n').slice(0, 1200);
          }
        }
      }
    } catch {
      // 忽略日志提取失败
    }
  }

  return {
    id: latest.id,
    status: latest.status,
    conclusion: latest.conclusion,
    htmlUrl: latest.html_url,
    createdAt: latest.created_at,
    updatedAt: latest.updated_at,
    failedStep,
    errorTail,
  };
}

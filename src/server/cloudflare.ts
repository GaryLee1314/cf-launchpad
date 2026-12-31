/**
 * Cloudflare REST API v4 纯 Web 标准编排层（100% 兼容 Cloudflare Workers）
 * 负责 Token 校验、Zone 查询、KV/D1/R2 创建与复用、内存 Pages Direct Upload、Git 集成与域名 SSL 绑定。
 */
import { blake3 } from '@noble/hashes/blake3.js';
import type { CfAccountInfo, CfTokenCapabilities, CfZoneInfo } from '../shared/types.ts';
import {
  assertValidCfTokenFormat,
  assertValidUploadJwtFormat,
  encodeBase64Bytes,
} from './security.ts';

const CF_API_BASE = 'https://api.cloudflare.com/client/v4';

export class CloudflareApiError extends Error {
  status: number;
  code?: number;
  constructor(message: string, status = 400, code?: number) {
    super(message);
    this.name = 'CloudflareApiError';
    this.status = status;
    this.code = code;
  }
}

interface CfEnvelope<T> {
  success: boolean;
  errors?: Array<{ code?: number; message: string }>;
  result: T;
}

/** 通用 Cloudflare API 请求封装 */
async function cfRequest<T>(
  token: string,
  apiPath: string,
  init: RequestInit = {},
  isUploadJwt = false
): Promise<T> {
  const cleanToken = isUploadJwt
    ? assertValidUploadJwtFormat(token)
    : assertValidCfTokenFormat(token);
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${cleanToken}`);
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const resp = await fetch(`${CF_API_BASE}${apiPath}`, { ...init, headers });
  const raw = await resp.text();
  let parsed: CfEnvelope<T> | null = null;
  try {
    parsed = JSON.parse(raw) as CfEnvelope<T>;
  } catch {
    throw new CloudflareApiError(`Cloudflare 返回非 JSON 响应 (HTTP ${resp.status})`, resp.status);
  }

  if (!resp.ok || !parsed.success) {
    const first = parsed.errors?.[0];
    const msg = first?.message || `Cloudflare API 请求失败 (HTTP ${resp.status})`;
    throw new CloudflareApiError(msg, resp.status, first?.code);
  }
  return parsed.result;
}

/** 校验 Cloudflare API Token 并拉取账户、托管域名及接口权限能力 */
export async function verifyCloudflareToken(token: string): Promise<{
  accounts: CfAccountInfo[];
  zones: CfZoneInfo[];
  capabilities: CfTokenCapabilities;
}> {
  const clean = assertValidCfTokenFormat(token);
  await cfRequest<{ status: string }>(clean, '/user/tokens/verify');

  const accounts = await cfRequest<Array<{ id: string; name: string }>>(
    clean,
    '/accounts?per_page=50'
  );
  if (!accounts || accounts.length === 0) {
    throw new CloudflareApiError('未获取到可用 Cloudflare 账户，请检查 Token 权限');
  }

  const primaryAccountId = accounts[0].id;

  let zones: CfZoneInfo[] = [];
  let canZones = false;
  try {
    const rawZones = await cfRequest<Array<{ id: string; name: string; status: string }>>(
      clean,
      '/zones?per_page=50'
    );
    zones = (rawZones || []).map((z) => ({
      id: z.id,
      name: z.name,
      status: z.status,
    }));
    canZones = true;
  } catch {
    zones = [];
    canZones = false;
  }

  // 主动探测该 Token 是否具备 Pages 与 Workers 读取权限，提前告知用户
  let canPages = false;
  try {
    await cfRequest<unknown>(clean, `/accounts/${encodeURIComponent(primaryAccountId)}/pages/projects?per_page=1`);
    canPages = true;
  } catch {
    canPages = false;
  }

  let canWorkers = false;
  try {
    await cfRequest<unknown>(clean, `/accounts/${encodeURIComponent(primaryAccountId)}/workers/scripts`);
    canWorkers = true;
  } catch {
    canWorkers = false;
  }

  const enrichedAccounts: CfAccountInfo[] = await Promise.all(
    accounts.map(async (a) => ({
      id: a.id,
      name: a.name,
      workersSubdomain: await getWorkersSubdomain(clean, a.id),
    }))
  );

  return {
    accounts: enrichedAccounts,
    zones,
    capabilities: {
      pages: canPages,
      workers: canWorkers,
      zones: canZones,
    },
  };
}

/** 获取账户的 workers.dev 子域前缀 */
export async function getWorkersSubdomain(
  token: string,
  accountId: string
): Promise<string | undefined> {
  try {
    const res = await cfRequest<{ subdomain?: string }>(
      token,
      `/accounts/${encodeURIComponent(accountId)}/workers/subdomain`
    );
    const sub = res?.subdomain?.trim();
    return sub || undefined;
  } catch {
    return undefined;
  }
}

/** 若 Pages 项目尚不存在则预创建空项目并写入绑定，便于 GitHub Actions 部署与域名绑定 */
export async function ensurePagesProjectPrecreated(params: {
  token: string;
  accountId: string;
  projectName: string;
  branch?: string;
  compatibilityDate: string;
  nodejsCompat: boolean;
  envVars: Array<{ key: string; value: string; isSecret: boolean }>;
  kvMap: Record<string, string>;
  d1Map: Record<string, string>;
  r2Map: Record<string, string>;
}): Promise<void> {
  const deploymentConfig = buildPagesDeploymentConfig({
    compatibilityDate: params.compatibilityDate,
    nodejsCompat: params.nodejsCompat,
    envVars: params.envVars,
    kvMap: params.kvMap,
    d1Map: params.d1Map,
    r2Map: params.r2Map,
  });
  await ensurePagesProject({
    token: params.token,
    accountId: params.accountId,
    projectName: params.projectName,
    productionBranch: params.branch,
    deploymentConfig,
  });
}

/** 创建或复用 KV 命名空间 */
export async function ensureKvNamespace(
  token: string,
  accountId: string,
  title: string
): Promise<{ id: string; title: string; reused: boolean }> {
  const existing = await cfRequest<Array<{ id: string; title: string }>>(
    token,
    `/accounts/${encodeURIComponent(accountId)}/storage/kv/namespaces?per_page=100`
  );
  const found = (existing || []).find((k) => k.title === title);
  if (found) {
    return { id: found.id, title: found.title, reused: true };
  }

  const created = await cfRequest<{ id: string; title: string }>(
    token,
    `/accounts/${encodeURIComponent(accountId)}/storage/kv/namespaces`,
    {
      method: 'POST',
      body: JSON.stringify({ title }),
    }
  );
  return { id: created.id, title: created.title, reused: false };
}

/** 创建或复用 D1 数据库 */
export async function ensureD1Database(
  token: string,
  accountId: string,
  name: string
): Promise<{ id: string; name: string; reused: boolean }> {
  const existing = await cfRequest<Array<{ uuid: string; name: string }>>(
    token,
    `/accounts/${encodeURIComponent(accountId)}/d1/database?per_page=100`
  );
  const found = (existing || []).find((d) => d.name === name);
  if (found) {
    return { id: found.uuid, name: found.name, reused: true };
  }

  const created = await cfRequest<{ uuid: string; name: string }>(
    token,
    `/accounts/${encodeURIComponent(accountId)}/d1/database`,
    {
      method: 'POST',
      body: JSON.stringify({ name }),
    }
  );
  return { id: created.uuid, name: created.name, reused: false };
}

/** 通过 Cloudflare D1 REST API 在云端直接执行 SQL 脚本（如初始化 schema.sql） */
export async function executeD1SqlViaApi(
  token: string,
  accountId: string,
  databaseId: string,
  sql: string
): Promise<void> {
  const cleanSql = sql.trim();
  if (!cleanSql) return;
  await cfRequest<unknown>(
    token,
    `/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(databaseId)}/query`,
    {
      method: 'POST',
      body: JSON.stringify({ sql: cleanSql }),
    }
  );
}

/** 创建或复用 R2 存储桶 */
export async function ensureR2Bucket(
  token: string,
  accountId: string,
  bucketName: string
): Promise<{ name: string; reused: boolean }> {
  const listResp = await cfRequest<{ buckets?: Array<{ name: string }> }>(
    token,
    `/accounts/${encodeURIComponent(accountId)}/r2/buckets`
  );
  const found = (listResp?.buckets || []).find((b) => b.name === bucketName);
  if (found) {
    return { name: found.name, reused: true };
  }

  await cfRequest<unknown>(token, `/accounts/${encodeURIComponent(accountId)}/r2/buckets`, {
    method: 'POST',
    body: JSON.stringify({ name: bucketName }),
  });
  return { name: bucketName, reused: false };
}

/** 根据文件名推断 HTTP Content-Type */
function guessContentType(filePath: string): string {
  const idx = filePath.lastIndexOf('.');
  const ext = idx >= 0 ? filePath.slice(idx).toLowerCase() : '';
  const map: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.htm': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.ico': 'image/x-icon',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.ttf': 'font/ttf',
    '.txt': 'text/plain; charset=utf-8',
    '.xml': 'application/xml; charset=utf-8',
    '.wasm': 'application/wasm',
    '.map': 'application/json',
  };
  return map[ext] || 'application/octet-stream';
}

/** 按 Cloudflare 官方规范计算 Pages Direct Upload 文件哈希 */
function computePagesBinaryHash(bytes: Uint8Array, fileName: string): {
  base64Value: string;
  hashHex: string;
} {
  const base64Value = encodeBase64Bytes(bytes);
  const dotIdx = fileName.lastIndexOf('.');
  const extWithoutDot = dotIdx >= 0 ? fileName.slice(dotIdx + 1).toLowerCase() : '';
  const inputBytes = new TextEncoder().encode(base64Value + extWithoutDot);
  const digest = blake3(inputBytes, { dkLen: 32 });
  const hashHex = Array.from(digest, (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 32);
  return { base64Value, hashHex };
}

interface CollectedPagesAsset {
  urlPath: string;
  base64Value: string;
  hashHex: string;
  contentType: string;
  sizeBytes: number;
}

/** 构造 Pages 项目的 deployment_configs 结构 */
function buildPagesDeploymentConfig(params: {
  compatibilityDate: string;
  nodejsCompat: boolean;
  envVars: Array<{ key: string; value: string; isSecret: boolean }>;
  kvMap: Record<string, string>;
  d1Map: Record<string, string>;
  r2Map: Record<string, string>;
}) {
  const envVarsObj: Record<string, { type: 'plain_text' | 'secret_text'; value: string }> = {};
  for (const item of params.envVars) {
    if (!item.key.trim()) continue;
    envVarsObj[item.key.trim()] = {
      type: item.isSecret ? 'secret_text' : 'plain_text',
      value: item.value,
    };
  }

  const kvNamespaces: Record<string, { namespace_id: string }> = {};
  for (const [binding, id] of Object.entries(params.kvMap)) {
    kvNamespaces[binding] = { namespace_id: id };
  }

  const d1Databases: Record<string, { id: string }> = {};
  for (const [binding, id] of Object.entries(params.d1Map)) {
    d1Databases[binding] = { id };
  }

  const r2Buckets: Record<string, { name: string }> = {};
  for (const [binding, name] of Object.entries(params.r2Map)) {
    r2Buckets[binding] = { name };
  }

  return {
    compatibility_date: params.compatibilityDate || '2025-11-04',
    ...(params.nodejsCompat ? { compatibility_flags: ['nodejs_compat'] } : {}),
    ...(Object.keys(envVarsObj).length > 0 ? { env_vars: envVarsObj } : {}),
    ...(Object.keys(kvNamespaces).length > 0 ? { kv_namespaces: kvNamespaces } : {}),
    ...(Object.keys(d1Databases).length > 0 ? { d1_databases: d1Databases } : {}),
    ...(Object.keys(r2Buckets).length > 0 ? { r2_buckets: r2Buckets } : {}),
  };
}

/** 创建或更新 Pages 项目配置 */
async function ensurePagesProject(params: {
  token: string;
  accountId: string;
  projectName: string;
  productionBranch?: string;
  deploymentConfig: ReturnType<typeof buildPagesDeploymentConfig>;
  githubSource?: { owner: string; repo: string; branch: string; buildCommand: string; outputDir: string };
}): Promise<{ subdomain: string; created: boolean }> {
  let exists = false;
  let subdomain = `${params.projectName}.pages.dev`;

  try {
    const existing = await cfRequest<{ name: string; subdomain?: string }>(
      params.token,
      `/accounts/${encodeURIComponent(params.accountId)}/pages/projects/${encodeURIComponent(params.projectName)}`
    );
    exists = Boolean(existing?.name);
    if (existing?.subdomain) subdomain = existing.subdomain;
  } catch (err) {
    if (!(err instanceof CloudflareApiError && err.status === 404)) {
      throw err;
    }
  }

  const resolvedBranch = params.productionBranch || params.githubSource?.branch || 'main';
  const bodyPayload: Record<string, unknown> = {
    production_branch: resolvedBranch,
    deployment_configs: {
      production: params.deploymentConfig,
      preview: params.deploymentConfig,
    },
  };

  if (params.githubSource) {
    bodyPayload.source = {
      type: 'github',
      config: {
        owner: params.githubSource.owner,
        repo_name: params.githubSource.repo,
        production_branch: params.githubSource.branch,
        deployments_enabled: true,
        production_deployments_enabled: true,
      },
    };
    bodyPayload.build_config = {
      build_command: params.githubSource.buildCommand,
      destination_dir: params.githubSource.outputDir === '.' ? '' : params.githubSource.outputDir,
      root_dir: '',
    };
  }

  if (!exists) {
    const created = await cfRequest<{ name: string; subdomain?: string }>(
      params.token,
      `/accounts/${encodeURIComponent(params.accountId)}/pages/projects`,
      {
        method: 'POST',
        body: JSON.stringify({
          name: params.projectName,
          ...bodyPayload,
        }),
      }
    );
    if (created?.subdomain) subdomain = created.subdomain;
    return { subdomain, created: true };
  }

  await cfRequest<unknown>(
    params.token,
    `/accounts/${encodeURIComponent(params.accountId)}/pages/projects/${encodeURIComponent(params.projectName)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(bodyPayload),
    }
  );
  return { subdomain, created: false };
}

/** 内存直传静态文件列表至 Cloudflare Pages */
export async function deployPagesMemoryFilesDirect(params: {
  token: string;
  accountId: string;
  projectName: string;
  branch?: string;
  files: Array<{ relPath: string; bytes: Uint8Array }>;
  compatibilityDate: string;
  nodejsCompat: boolean;
  enableStaticRoutes: boolean;
  envVars: Array<{ key: string; value: string; isSecret: boolean }>;
  kvMap: Record<string, string>;
  d1Map: Record<string, string>;
  r2Map: Record<string, string>;
  onLog: (msg: string) => void;
}): Promise<{ pagesDevDomain: string; deploymentUrl: string; fileCount: number }> {
  const deploymentConfig = buildPagesDeploymentConfig({
    compatibilityDate: params.compatibilityDate,
    nodejsCompat: params.nodejsCompat,
    envVars: params.envVars,
    kvMap: params.kvMap,
    d1Map: params.d1Map,
    r2Map: params.r2Map,
  });

  const { subdomain, created } = await ensurePagesProject({
    token: params.token,
    accountId: params.accountId,
    projectName: params.projectName,
    productionBranch: params.branch,
    deploymentConfig,
  });
  params.onLog(
    created
      ? `已新建 Pages 项目「${params.projectName}」并写入绑定与环境变量`
      : `已同步更新 Pages 项目「${params.projectName}」配置`
  );

  const assets: CollectedPagesAsset[] = [];
  let workerJsBytes: Uint8Array | null = null;

  for (const file of params.files) {
    const rel = file.relPath.replace(/^\/+/, '');
    if (rel === '_worker.js') {
      workerJsBytes = file.bytes;
      continue;
    }
    const { base64Value, hashHex } = computePagesBinaryHash(file.bytes, rel);
    assets.push({
      urlPath: `/${rel}`,
      base64Value,
      hashHex,
      contentType: guessContentType(rel),
      sizeBytes: file.bytes.byteLength,
    });
  }

  if (params.enableStaticRoutes && !assets.some((a) => a.urlPath === '/_routes.json')) {
    const routesBytes = new TextEncoder().encode(
      JSON.stringify({ version: 1, include: ['/api/*'], exclude: [] }, null, 2)
    );
    const { base64Value, hashHex } = computePagesBinaryHash(routesBytes, '_routes.json');
    assets.push({
      urlPath: '/_routes.json',
      base64Value,
      hashHex,
      contentType: 'application/json; charset=utf-8',
      sizeBytes: routesBytes.byteLength,
    });
  }

  const uploadTokenResp = await cfRequest<{ jwt: string }>(
    params.token,
    `/accounts/${encodeURIComponent(params.accountId)}/pages/projects/${encodeURIComponent(params.projectName)}/upload-token`
  );
  const uploadJwt = uploadTokenResp.jwt;

  const manifest: Record<string, string> = {};
  const uniqueMap = new Map<string, CollectedPagesAsset>();
  for (const item of assets) {
    manifest[item.urlPath] = item.hashHex;
    if (!uniqueMap.has(item.hashHex)) {
      uniqueMap.set(item.hashHex, item);
    }
  }

  const uniqueAssets = Array.from(uniqueMap.values());
  const batches: CollectedPagesAsset[][] = [];
  let batch: CollectedPagesAsset[] = [];
  let batchBytes = 0;

  for (const item of uniqueAssets) {
    // 预留 Base64 膨胀（约 1.34 倍）与 JSON 包装体积，单批原始字节限制在 3.5MB
    if (batch.length >= 40 || (batch.length > 0 && batchBytes + item.sizeBytes > 3.5 * 1024 * 1024)) {
      batches.push(batch);
      batch = [];
      batchBytes = 0;
    }
    batch.push(item);
    batchBytes += item.sizeBytes;
  }
  if (batch.length > 0) batches.push(batch);

  for (let i = 0; i < batches.length; i++) {
    await cfRequest<unknown>(
      uploadJwt,
      '/pages/assets/upload',
      {
        method: 'POST',
        body: JSON.stringify(
          batches[i].map((b) => ({
            key: b.hashHex,
            value: b.base64Value,
            metadata: { contentType: b.contentType },
            base64: true,
          }))
        ),
      },
      true
    );
    params.onLog(`云端资产直传进度：${i + 1}/${batches.length} 批完成`);
  }

  if (uniqueAssets.length > 0) {
    await cfRequest<unknown>(
      uploadJwt,
      '/pages/assets/upsert-hashes',
      {
        method: 'POST',
        body: JSON.stringify({ hashes: uniqueAssets.map((a) => a.hashHex) }),
      },
      true
    );
  }

  const formData = new FormData();
  formData.set('manifest', JSON.stringify(manifest));
  if (workerJsBytes) {
    formData.set(
      '_worker.js',
      new Blob([new Uint8Array(workerJsBytes)], { type: 'application/javascript+module' }),
      '_worker.js'
    );
  }

  const deployment = await cfRequest<{ id: string; url?: string }>(
    params.token,
    `/accounts/${encodeURIComponent(params.accountId)}/pages/projects/${encodeURIComponent(params.projectName)}/deployments`,
    {
      method: 'POST',
      body: formData,
    }
  );

  return {
    pagesDevDomain: subdomain,
    deploymentUrl: deployment.url || `https://${subdomain}`,
    fileCount: assets.length,
  };
}

/** 创建并触发关联 GitHub 仓库的 Cloudflare Pages 原生构建 */
export async function deployPagesWithGithubIntegration(params: {
  token: string;
  accountId: string;
  projectName: string;
  owner: string;
  repo: string;
  branch: string;
  buildCommand: string;
  outputDir: string;
  compatibilityDate: string;
  nodejsCompat: boolean;
  envVars: Array<{ key: string; value: string; isSecret: boolean }>;
  kvMap: Record<string, string>;
  d1Map: Record<string, string>;
  r2Map: Record<string, string>;
}): Promise<{ pagesDevDomain: string; deploymentUrl: string }> {
  const deploymentConfig = buildPagesDeploymentConfig({
    compatibilityDate: params.compatibilityDate,
    nodejsCompat: params.nodejsCompat,
    envVars: params.envVars,
    kvMap: params.kvMap,
    d1Map: params.d1Map,
    r2Map: params.r2Map,
  });

  const { subdomain } = await ensurePagesProject({
    token: params.token,
    accountId: params.accountId,
    projectName: params.projectName,
    deploymentConfig,
    githubSource: {
      owner: params.owner,
      repo: params.repo,
      branch: params.branch,
      buildCommand: params.buildCommand,
      outputDir: params.outputDir,
    },
  });

  const triggered = await cfRequest<{ id: string; url?: string }>(
    params.token,
    `/accounts/${encodeURIComponent(params.accountId)}/pages/projects/${encodeURIComponent(params.projectName)}/deployments`,
    {
      method: 'POST',
      body: JSON.stringify({ branch: params.branch }),
    }
  );

  return {
    pagesDevDomain: subdomain,
    deploymentUrl: triggered?.url || `https://${subdomain}`,
  };
}

/** 根据域名最长后缀匹配所属的 Cloudflare Zone ID */
async function findZoneForDomain(
  token: string,
  domain: string,
  cachedZones?: Array<{ id: string; name: string }>
): Promise<string | undefined> {
  const zones =
    cachedZones ??
    (await cfRequest<Array<{ id: string; name: string }>>(token, '/zones?per_page=50'));
  const normalized = domain.trim().toLowerCase();
  const matched = (zones || [])
    .filter((z) => normalized === z.name || normalized.endsWith(`.${z.name}`))
    .sort((a, b) => b.name.length - a.name.length)[0];
  return matched?.id;
}

/** 为 Pages 项目绑定自定义域名、写入 DNS CNAME 并轮询等待 SSL 激活 */
export async function bindPagesCustomDomain(params: {
  token: string;
  accountId: string;
  projectName: string;
  pagesDevDomain: string;
  customDomain: string;
  zoneId?: string;
  waitForSsl?: boolean;
  onLog: (msg: string) => void;
}): Promise<{ status: string; domainUrl: string }> {
  const domain = params.customDomain.trim().toLowerCase();

  let zoneId = params.zoneId;
  if (!zoneId) {
    zoneId = await findZoneForDomain(params.token, domain);
  }

  if (zoneId) {
    const existingRecords = await cfRequest<Array<{ id: string; type: string; content: string }>>(
      params.token,
      `/zones/${encodeURIComponent(zoneId)}/dns_records?name=${encodeURIComponent(domain)}`
    );
    const cnameRecord = (existingRecords || []).find((r) => r.type === 'CNAME');
    if (cnameRecord) {
      if (cnameRecord.content !== params.pagesDevDomain) {
        await cfRequest<unknown>(
          params.token,
          `/zones/${encodeURIComponent(zoneId)}/dns_records/${encodeURIComponent(cnameRecord.id)}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              type: 'CNAME',
              name: domain,
              content: params.pagesDevDomain,
              proxied: true,
            }),
          }
        );
        params.onLog(`已更新 DNS CNAME：${domain} → ${params.pagesDevDomain}`);
      }
    } else {
      const conflictingRecords = (existingRecords || []).filter(
        (r) => r.type === 'A' || r.type === 'AAAA'
      );
      if (conflictingRecords.length > 0) {
        const types = Array.from(new Set(conflictingRecords.map((r) => r.type))).join('/');
        throw new CloudflareApiError(
          `域名 ${domain} 已存在 ${types} 解析记录，无法直接创建 CNAME；请先在 Cloudflare DNS 中移除旧记录后再重试`,
          409
        );
      }
      await cfRequest<unknown>(
        params.token,
        `/zones/${encodeURIComponent(zoneId)}/dns_records`,
        {
          method: 'POST',
          body: JSON.stringify({
            type: 'CNAME',
            name: domain,
            content: params.pagesDevDomain,
            proxied: true,
          }),
        }
      );
      params.onLog(`已添加 DNS CNAME：${domain} → ${params.pagesDevDomain}`);
    }
  } else {
    params.onLog(`未在当前账号匹配到 ${domain} 的 Zone，请确认外部 DNS 已 CNAME 至 ${params.pagesDevDomain}`);
  }

  try {
    await cfRequest<unknown>(
      params.token,
      `/accounts/${encodeURIComponent(params.accountId)}/pages/projects/${encodeURIComponent(params.projectName)}/domains`,
      {
        method: 'POST',
        body: JSON.stringify({ name: domain }),
      }
    );
    params.onLog(`已绑定自定义域名 ${domain}`);
  } catch (err) {
    if (!(err instanceof CloudflareApiError && err.message.toLowerCase().includes('already'))) {
      throw err;
    }
  }

  let status = 'initializing';
  if (params.waitForSsl) {
    params.onLog('正在等待 Cloudflare 签发 SSL 证书（最多等待 30 秒）...');
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      try {
        const info = await cfRequest<{ status?: string }>(
          params.token,
          `/accounts/${encodeURIComponent(params.accountId)}/pages/projects/${encodeURIComponent(params.projectName)}/domains/${encodeURIComponent(domain)}`
        );
        status = info?.status || status;
        if (status === 'active') {
          params.onLog(`自定义域名 https://${domain} SSL 证书已激活！`);
          break;
        }
      } catch {
        // 忽略轮询瞬时错误
      }
      await new Promise((r) => setTimeout(r, 3000));
    }
  }

  return { status, domainUrl: `https://${domain}` };
}

/** 删除 Pages 项目前先清理所有关联的自定义域名及指向该项目的 CNAME 记录 */
async function cleanupPagesDomainsAndDns(params: {
  token: string;
  accountId: string;
  projectName: string;
}): Promise<{ unboundDomains: string[]; deletedDnsCount: number }> {
  const domainsPath = `/accounts/${encodeURIComponent(params.accountId)}/pages/projects/${encodeURIComponent(params.projectName)}/domains`;
  const domainList = await cfRequest<Array<{ id?: string; name?: string }>>(
    params.token,
    domainsPath
  );
  const domainNames = (domainList || [])
    .map((d) => d.name?.trim().toLowerCase())
    .filter((name): name is string => Boolean(name));

  if (domainNames.length === 0) {
    return { unboundDomains: [], deletedDnsCount: 0 };
  }

  let cachedZones: Array<{ id: string; name: string }> = [];
  try {
    cachedZones =
      (await cfRequest<Array<{ id: string; name: string }>>(params.token, '/zones?per_page=50')) ||
      [];
  } catch {
    // 若当前 Token 未授予 Zone 列表读取权限，则仅解绑 Pages 自定义域名，不阻断项目删除
    cachedZones = [];
  }

  const normalizedProject = params.projectName.trim().toLowerCase();
  const unboundDomains: string[] = [];
  let deletedDnsCount = 0;

  for (const domainName of domainNames) {
    try {
      await cfRequest<unknown>(
        params.token,
        `${domainsPath}/${encodeURIComponent(domainName)}`,
        { method: 'DELETE' }
      );
      unboundDomains.push(domainName);
    } catch (err) {
      if (!(err instanceof CloudflareApiError && err.status === 404)) {
        throw err;
      }
    }

    // 同步清理托管域下指向当前 Pages 项目的 CNAME 记录（非托管或无权限时静默跳过）
    if (cachedZones.length > 0) {
      try {
        const zoneId = await findZoneForDomain(params.token, domainName, cachedZones);
        if (zoneId) {
          const records = await cfRequest<Array<{ id: string; type: string; content?: string }>>(
            params.token,
            `/zones/${encodeURIComponent(zoneId)}/dns_records?name=${encodeURIComponent(domainName)}&type=CNAME`
          );
          for (const rec of records || []) {
            const target = (rec.content || '').trim().toLowerCase();
            const isTargetPages =
              target === `${normalizedProject}.pages.dev` ||
              (target.startsWith(`${normalizedProject}-`) && target.endsWith('.pages.dev'));
            if (isTargetPages) {
              await cfRequest<unknown>(
                params.token,
                `/zones/${encodeURIComponent(zoneId)}/dns_records/${encodeURIComponent(rec.id)}`,
                { method: 'DELETE' }
              );
              deletedDnsCount += 1;
            }
          }
        }
      } catch {
        // 清理 DNS 记录失败不阻断项目删除
      }
    }
  }

  return { unboundDomains, deletedDnsCount };
}

/** 删除 Cloudflare 线上的 Pages 项目或 Worker 服务（保留 KV/D1/R2 数据防止误删） */
export async function deleteCloudflareProject(params: {
  token: string;
  accountId: string;
  projectName: string;
  target: 'pages' | 'workers';
}): Promise<{ deletedRemote: boolean; message: string }> {
  const path =
    params.target === 'pages'
      ? `/accounts/${encodeURIComponent(params.accountId)}/pages/projects/${encodeURIComponent(params.projectName)}`
      : `/accounts/${encodeURIComponent(params.accountId)}/workers/scripts/${encodeURIComponent(params.projectName)}?force=true`;

  try {
    let unboundDomains: string[] = [];
    let deletedDnsCount = 0;

    if (params.target === 'pages') {
      const cleanupRes = await cleanupPagesDomainsAndDns({
        token: params.token,
        accountId: params.accountId,
        projectName: params.projectName,
      });
      unboundDomains = cleanupRes.unboundDomains;
      deletedDnsCount = cleanupRes.deletedDnsCount;
    }

    try {
      await cfRequest<unknown>(params.token, path, { method: 'DELETE' });
    } catch (err) {
      // 若刚刚解绑域名后 Cloudflare 控制面存在短暂同步延迟，等待 600ms 重试一次
      if (
        params.target === 'pages' &&
        err instanceof CloudflareApiError &&
        err.message.toLowerCase().includes('custom domains')
      ) {
        await new Promise((r) => setTimeout(r, 600));
        await cfRequest<unknown>(params.token, path, { method: 'DELETE' });
      } else {
        throw err;
      }
    }

    const cleanupNotes: string[] = [];
    if (unboundDomains.length > 0) {
      cleanupNotes.push(`解绑域名 ${unboundDomains.join('、')}`);
    }
    if (deletedDnsCount > 0) {
      cleanupNotes.push(`清理 ${deletedDnsCount} 条 CNAME 记录`);
    }
    const suffix = cleanupNotes.length > 0 ? `（已自动${cleanupNotes.join('并')}）` : '';

    return {
      deletedRemote: true,
      message: `已彻底删除 Cloudflare 线上 ${params.target === 'pages' ? 'Pages 项目' : 'Worker 服务'}「${params.projectName}」${suffix}`,
    };
  } catch (err) {
    if (err instanceof CloudflareApiError && err.status === 404) {
      return {
        deletedRemote: false,
        message: `Cloudflare 线上未找到「${params.projectName}」（可能已被手动删除），已同步清理本地记录`,
      };
    }
    throw err;
  }
}

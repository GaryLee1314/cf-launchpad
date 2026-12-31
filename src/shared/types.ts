/**
 * Aurora Launchpad（纯云端无状态版）前后端共享类型定义
 */

/** Cloudflare 账户信息 */
export interface CfAccountInfo {
  id: string;
  name: string;
  workersSubdomain?: string;
}

/** Cloudflare 托管域名 Zone 信息 */
export interface CfZoneInfo {
  id: string;
  name: string;
  status: string;
}

/** Cloudflare Token 能力探测结果 */
export interface CfTokenCapabilities {
  pages: boolean;
  workers: boolean;
  zones: boolean;
}

/** 保存在用户浏览器 localStorage 的 Cloudflare 账号档案 */
export interface CfProfileLocal {
  id: string;
  alias: string;
  token: string;
  accountId: string;
  accountName: string;
  zones: CfZoneInfo[];
  defaultZone: string;
  workersSubdomain?: string;
  capabilities?: CfTokenCapabilities;
  createdAt: string;
}

/** 保存在用户浏览器 localStorage 的 GitHub 账号档案 */
export interface GithubProfileLocal {
  username: string;
  name?: string;
  avatarUrl?: string;
  token: string;
  updatedAt: string;
}

/** 部署目标平台 */
export type DeployTarget = 'pages' | 'workers';

/** 纯云端 GitHub 部署方式 */
export type GithubDeployMode = 'github_actions' | 'cf_git' | 'direct_static';

/** KV 命名空间绑定配置 */
export interface KvBindingConfig {
  binding: string;
  namespaceTitle: string;
  namespaceId?: string;
  autoCreate: boolean;
}

/** D1 数据库绑定配置 */
export interface D1BindingConfig {
  binding: string;
  databaseName: string;
  databaseId?: string;
  schemaFile?: string;
  autoCreate: boolean;
}

/** R2 存储桶绑定配置 */
export interface R2BindingConfig {
  binding: string;
  bucketName: string;
  autoCreate: boolean;
}

/** 环境变量条目 */
export interface EnvVarEntry {
  key: string;
  value: string;
  isSecret: boolean;
  selected: boolean;
  source: 'example' | 'manual';
}

/** GitHub 仓库智能探测清单 */
export interface ProjectManifest {
  githubRepo: string;
  githubBranch: string;
  suggestedProjectName: string;
  recommendedMode: GithubDeployMode;
  framework: string;
  target: DeployTarget;
  packageManager: 'npm' | 'pnpm' | 'yarn' | 'bun' | 'none';
  installCommand: string;
  buildCommand: string;
  outputDir: string;
  workerEntry?: string;
  assetsBinding?: string;
  hasWranglerConfig: boolean;
  wranglerFileName?: string;
  enableSpaFallback: boolean;
  enableStaticRoutes: boolean;
  compatibilityDate: string;
  nodejsCompat: boolean;
  envVars: EnvVarEntry[];
  kvBindings: KvBindingConfig[];
  d1Bindings: D1BindingConfig[];
  r2Bindings: R2BindingConfig[];
  notes: string[];
}

/** 发起无状态云端部署请求载荷（Token 仅随单次请求在内存中转，绝不落盘） */
export interface CloudDeployRequest {
  cfToken: string;
  cfAccountId: string;
  githubToken?: string;
  githubRepo: string;
  githubBranch: string;
  deployMode: GithubDeployMode;
  projectName: string;
  framework: string;
  target: DeployTarget;
  installCommand: string;
  buildCommand: string;
  outputDir: string;
  workerEntry?: string;
  assetsBinding?: string;
  enableSpaFallback: boolean;
  enableStaticRoutes: boolean;
  writeWranglerFile: boolean;
  compatibilityDate: string;
  nodejsCompat: boolean;
  envVars: Array<{
    key: string;
    value: string;
    isSecret: boolean;
  }>;
  kvBindings: KvBindingConfig[];
  d1Bindings: D1BindingConfig[];
  r2Bindings: R2BindingConfig[];
  customDomain?: string;
  zoneId?: string;
  waitForSsl?: boolean;
}

/** 保存在浏览器 localStorage 的已部署项目台账（不保存密钥明文） */
export interface DeployedProjectRecord {
  id: string;
  projectName: string;
  cfProfileId: string;
  cfProfileAlias: string;
  githubRepo: string;
  githubBranch: string;
  deployMode: GithubDeployMode;
  target: DeployTarget;
  framework: string;
  primaryUrl: string;
  customDomain?: string;
  actionsUrl?: string;
  lastStatus: 'success' | 'failed';
  lastDeployedAt: string;
  configSnapshot: Omit<CloudDeployRequest, 'cfToken' | 'githubToken' | 'envVars'>;
}

/** 单次部署 SSE 流日志事件 */
export interface DeployLogEvent {
  seq: number;
  time: string;
  level: 'info' | 'step' | 'success' | 'warn' | 'error';
  stage?: string;
  message: string;
  done?: boolean;
  result?: {
    success: boolean;
    primaryUrl?: string;
    pagesDevUrl?: string;
    customDomainUrl?: string;
    actionsUrl?: string;
    actionsRunUrl?: string;
    error?: string;
  };
}

/** GitHub 仓库简要列表项 */
export interface GithubRepoSummary {
  fullName: string;
  name: string;
  owner: string;
  private: boolean;
  defaultBranch: string;
  description?: string;
  updatedAt: string;
}

/** GitHub Actions 最新一次运行状态 */
export interface GithubWorkflowRunStatus {
  id: number;
  status: string;
  conclusion: string | null;
  htmlUrl: string;
  createdAt: string;
  updatedAt: string;
  failedStep?: string;
  errorTail?: string;
}

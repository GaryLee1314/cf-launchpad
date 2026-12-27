/**
 * 云端 GitHub 仓库智能探测器（100% 纯 Web 标准实现，无 Node/磁盘依赖）
 * 根据仓库根目录文件树与关键配置文件自动推断框架、构建配置、部署模式与资源绑定。
 */
import type {
  D1BindingConfig,
  DeployTarget,
  EnvVarEntry,
  GithubDeployMode,
  KvBindingConfig,
  ProjectManifest,
  R2BindingConfig,
} from '../shared/types.ts';

/** 规范化为合法 Cloudflare 项目名 */
export function sanitizeProjectName(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 56);
  return cleaned || 'aurora-app';
}

/** 剥离 JSONC 中的注释和尾随逗号 */
export function parseJsonc<T = Record<string, unknown>>(raw: string): T | null {
  try {
    const withoutComments = raw.replace(
      /\\"|"(?:\\"|[^"])*"|(\/\/.*|\/\*[\s\S]*?\*\/)/g,
      (match, comment) => (comment ? '' : match)
    );
    const withoutTrailingCommas = withoutComments.replace(/,\s*([}\]])/g, '$1');
    return JSON.parse(withoutTrailingCommas) as T;
  } catch {
    return null;
  }
}

/** 解析 .env.example / .dev.vars.example 模板变量 */
export function parseDotEnvExample(content: string): EnvVarEntry[] {
  const entries: EnvVarEntry[] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim().replace(/^export\s+/, '');
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    const upper = key.toUpperCase();
    const isSecret =
      upper.includes('SECRET') ||
      upper.includes('TOKEN') ||
      upper.includes('KEY') ||
      upper.includes('PASS') ||
      upper.includes('PRIVATE');
    entries.push({
      key,
      value,
      isSecret,
      selected: Boolean(value),
      source: 'example',
    });
  }
  return entries;
}

/** 轻量提取 wrangler.toml 关键配置 */
function parseSimpleWranglerToml(raw: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const field of ['name', 'main', 'compatibility_date', 'pages_build_output_dir']) {
    const m = raw.match(new RegExp(`^\\s*${field}\\s*=\\s*["']([^"']+)["']`, 'm'));
    if (m) result[field] = m[1];
  }
  const assetsMatch = raw.match(/\[assets\][\s\S]*?directory\s*=\s*["']([^"']+)["']/m);
  if (assetsMatch) {
    result.assets = { directory: assetsMatch[1] };
  }
  const compatMatch = raw.match(/compatibility_flags\s*=\s*\[([^\]]*)\]/m);
  if (compatMatch) {
    result.compatibility_flags = compatMatch[1]
      .split(',')
      .map((s) => s.trim().replace(/^["']|["']$/g, ''))
      .filter(Boolean);
  }
  const kvBlocks = Array.from(raw.matchAll(/\[\[kv_namespaces\]\]([\s\S]*?)(?=\n\[|$)/g));
  if (kvBlocks.length > 0) {
    result.kv_namespaces = kvBlocks
      .map((b) => {
        const bm = b[1].match(/binding\s*=\s*["']([^"']+)["']/);
        const im = b[1].match(/id\s*=\s*["']([^"']+)["']/);
        return bm ? { binding: bm[1], id: im?.[1] } : null;
      })
      .filter(Boolean);
  }
  const d1Blocks = Array.from(raw.matchAll(/\[\[d1_databases\]\]([\s\S]*?)(?=\n\[|$)/g));
  if (d1Blocks.length > 0) {
    result.d1_databases = d1Blocks
      .map((b) => {
        const bm = b[1].match(/binding\s*=\s*["']([^"']+)["']/);
        const nm = b[1].match(/database_name\s*=\s*["']([^"']+)["']/);
        const im = b[1].match(/database_id\s*=\s*["']([^"']+)["']/);
        return bm ? { binding: bm[1], database_name: nm?.[1] || 'app-db', database_id: im?.[1] } : null;
      })
      .filter(Boolean);
  }
  const r2Blocks = Array.from(raw.matchAll(/\[\[r2_buckets\]\]([\s\S]*?)(?=\n\[|$)/g));
  if (r2Blocks.length > 0) {
    result.r2_buckets = r2Blocks
      .map((b) => {
        const bm = b[1].match(/binding\s*=\s*["']([^"']+)["']/);
        const nm = b[1].match(/bucket_name\s*=\s*["']([^"']+)["']/);
        return bm ? { binding: bm[1], bucket_name: nm?.[1] || 'app-bucket' } : null;
      })
      .filter(Boolean);
  }
  return result;
}

/** 探测云端 GitHub 仓库结构并输出标准清单 */
export function detectGithubProjectFromFiles(params: {
  owner: string;
  repo: string;
  branch: string;
  fileNames: string[];
  filesContent: Record<string, string>;
}): ProjectManifest {
  const { fileNames, filesContent } = params;
  const notes: string[] = [];

  let pkgJson: Record<string, unknown> | null = null;
  if (filesContent['package.json']) {
    try {
      pkgJson = JSON.parse(filesContent['package.json']) as Record<string, unknown>;
    } catch {
      pkgJson = null;
    }
  }

  let wranglerObj: Record<string, unknown> | null = null;
  let wranglerFileName: string | undefined;
  for (const candidate of ['wrangler.jsonc', 'wrangler.json', 'wrangler.toml']) {
    if (filesContent[candidate]) {
      wranglerFileName = candidate;
      wranglerObj = candidate.endsWith('.toml')
        ? parseSimpleWranglerToml(filesContent[candidate])
        : parseJsonc(filesContent[candidate]);
      break;
    }
  }

  const envMap = new Map<string, EnvVarEntry>();
  for (const envFile of ['.env.example', '.dev.vars.example']) {
    if (filesContent[envFile]) {
      for (const item of parseDotEnvExample(filesContent[envFile])) {
        envMap.set(item.key, item);
      }
    }
  }

  const deps: Record<string, string> = {
    ...((pkgJson?.dependencies as Record<string, string> | undefined) || {}),
    ...((pkgJson?.devDependencies as Record<string, string> | undefined) || {}),
  };
  const scripts = (pkgJson?.scripts as Record<string, string> | undefined) || {};

  // 1. 识别包管理器
  let packageManager: ProjectManifest['packageManager'] = 'none';
  if (pkgJson) {
    if (fileNames.includes('pnpm-lock.yaml')) packageManager = 'pnpm';
    else if (fileNames.includes('yarn.lock')) packageManager = 'yarn';
    else if (fileNames.includes('bun.lockb') || fileNames.includes('bun.lock')) packageManager = 'bun';
    else packageManager = 'npm';
  }

  const runPrefix =
    packageManager === 'pnpm'
      ? 'pnpm'
      : packageManager === 'yarn'
        ? 'yarn'
        : packageManager === 'bun'
          ? 'bun run'
          : 'npm run';

  const installCommand =
    packageManager === 'none'
      ? ''
      : packageManager === 'pnpm'
        ? 'pnpm install'
        : packageManager === 'yarn'
          ? 'yarn install'
          : packageManager === 'bun'
            ? 'bun install'
            : 'npm install';

  // 2. 识别框架、部署目标与推荐纯云端部署方式
  let framework = '纯静态网页';
  let target: DeployTarget = 'pages';
  let recommendedMode: GithubDeployMode = 'github_actions';
  let buildCommand = '';
  let outputDir = '.';
  let workerEntry: string | undefined;
  let enableSpaFallback = false;
  let enableStaticRoutes = false;

  const hasWorkerJs = fileNames.includes('_worker.js');
  const hasFunctionsDir = fileNames.includes('functions');
  const hasHono = Boolean(deps.hono);
  const hasAstro = Boolean(deps.astro);
  const hasNext = Boolean(deps.next);
  const hasVite = Boolean(deps.vite);
  const hasReactOrVue = Boolean(deps.react || deps.vue || deps.svelte);

  if (wranglerObj?.main || (hasHono && !hasVite)) {
    framework = hasHono ? 'Hono / Cloudflare Workers' : 'Cloudflare Workers';
    target = 'workers';
    recommendedMode = 'github_actions';
    workerEntry = (wranglerObj?.main as string | undefined) || 'src/index.ts';
    const assetsDir = (wranglerObj?.assets as { directory?: string } | undefined)?.directory;
    outputDir = assetsDir || '';
    if (scripts.build) {
      buildCommand = `${runPrefix} build`;
    }
    notes.push('检测到 Worker 入口，推荐使用「自动注入 GitHub Actions」在云端自动完成构建与发布。');
  } else if (hasAstro) {
    framework = 'Astro';
    target = wranglerObj?.main ? 'workers' : 'pages';
    buildCommand = scripts.build ? `${runPrefix} build` : 'npx astro build';
    outputDir = 'dist';
    notes.push('检测到 Astro 项目，默认构建目录为 dist。');
  } else if (hasNext) {
    framework = 'Next.js';
    const hasOpenNext = Boolean(deps['@opennextjs/cloudflare']);
    target = hasOpenNext ? 'workers' : 'pages';
    buildCommand = scripts.build ? `${runPrefix} build` : 'npx next build';
    outputDir = hasOpenNext ? '.open-next/assets' : 'out';
    notes.push(
      hasOpenNext
        ? '检测到 @opennextjs/cloudflare，已适配 Workers 输出目录。'
        : '若使用 Next.js 静态导出，请确保 next.config 中已启用 output: "export"。'
    );
  } else if (hasVite) {
    const isFullStackPages = Boolean(deps['@hono/node-server'] || hasFunctionsDir || hasWorkerJs);
    framework = hasReactOrVue ? 'Vite + React/Vue' : 'Vite';
    target = 'pages';
    if (scripts['build:pages']) {
      buildCommand = `${runPrefix} build:pages`;
    } else if (scripts.build) {
      buildCommand = `${runPrefix} build`;
    } else {
      buildCommand = 'npx vite build';
    }
    outputDir = (wranglerObj?.pages_build_output_dir as string | undefined) || (scripts['build:pages'] ? 'dist/client' : 'dist');
    enableSpaFallback = !isFullStackPages;
    enableStaticRoutes = isFullStackPages || hasFunctionsDir || hasWorkerJs;
  } else if (pkgJson && scripts.build) {
    framework = 'Node / 前端构建工程';
    target = 'pages';
    buildCommand = `${runPrefix} build`;
    outputDir = 'dist';
  } else if (hasWorkerJs) {
    framework = 'Cloudflare Pages (_worker.js)';
    target = 'pages';
    recommendedMode = 'direct_static';
    outputDir = '.';
    workerEntry = '_worker.js';
    enableStaticRoutes = true;
    notes.push('检测到原生 _worker.js，可使用「纯静态/产物云端直传」3 秒直接上线！');
  } else {
    framework = '纯静态 HTML';
    target = 'pages';
    recommendedMode = 'direct_static';
    buildCommand = '';
    outputDir = fileNames.includes('public') && !fileNames.includes('index.html') ? 'public' : '.';
    notes.push('纯静态仓库无需构建步骤，推荐直接选用「纯静态/产物云端直传」即时上线。');
  }

  const rawName =
    (wranglerObj?.name as string | undefined) ||
    (pkgJson?.name as string | undefined) ||
    params.repo;
  const suggestedProjectName = sanitizeProjectName(rawName);

  const compatDate =
    (wranglerObj?.compatibility_date as string | undefined) ||
    new Date().toISOString().slice(0, 10);
  const flags = (wranglerObj?.compatibility_flags as string[] | undefined) || [];
  const nodejsCompat = flags.includes('nodejs_compat');

  const schemaFile = fileNames.find((f) => f === 'schema.sql');

  const kvBindings: KvBindingConfig[] = Array.isArray(wranglerObj?.kv_namespaces)
    ? (wranglerObj.kv_namespaces as Array<{ binding?: string; id?: string }>)
        .filter((k) => Boolean(k?.binding))
        .map((k) => ({
          binding: String(k.binding),
          namespaceTitle: `${suggestedProjectName}-${String(k.binding).toLowerCase()}`,
          namespaceId: k.id,
          autoCreate: !k.id,
        }))
    : [];

  const d1Bindings: D1BindingConfig[] = Array.isArray(wranglerObj?.d1_databases)
    ? (wranglerObj.d1_databases as Array<{ binding?: string; database_name?: string; database_id?: string }>)
        .filter((d) => Boolean(d?.binding))
        .map((d) => ({
          binding: String(d.binding),
          databaseName: d.database_name || `${suggestedProjectName}-db`,
          databaseId: d.database_id,
          schemaFile,
          autoCreate: !d.database_id,
        }))
    : [];

  const r2Bindings: R2BindingConfig[] = Array.isArray(wranglerObj?.r2_buckets)
    ? (wranglerObj.r2_buckets as Array<{ binding?: string; bucket_name?: string }>)
        .filter((r) => Boolean(r?.binding))
        .map((r) => ({
          binding: String(r.binding),
          bucketName: r.bucket_name || `${suggestedProjectName}-bucket`,
          autoCreate: true,
        }))
    : [];

  if (schemaFile && d1Bindings.length === 0) {
    d1Bindings.push({
      binding: 'DB',
      databaseName: `${suggestedProjectName}-db`,
      schemaFile,
      autoCreate: true,
    });
    notes.push(`检测到 ${schemaFile}，已自动建议创建 D1 数据库并在工作流中添加远程建表步骤。`);
  }

  const assetsBinding = (wranglerObj?.assets as { binding?: string } | undefined)?.binding;

  return {
    githubRepo: `${params.owner}/${params.repo}`,
    githubBranch: params.branch,
    suggestedProjectName,
    recommendedMode,
    framework,
    target,
    packageManager,
    installCommand,
    buildCommand,
    outputDir,
    workerEntry,
    assetsBinding,
    hasWranglerConfig: Boolean(wranglerFileName),
    wranglerFileName,
    enableSpaFallback,
    enableStaticRoutes,
    compatibilityDate: compatDate,
    nodejsCompat,
    envVars: Array.from(envMap.values()),
    kvBindings,
    d1Bindings,
    r2Bindings,
    notes,
  };
}

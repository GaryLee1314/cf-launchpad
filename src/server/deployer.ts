/**
 * 纯无状态云端部署编排器（100% 兼容 Cloudflare Workers）
 * 支持三种纯云端部署方式：
 * 1. 自动注入 GitHub Actions CI/CD（全类型通吃，自动回填 KV/D1/R2 ID 与 D1 建表）
 * 2. 绑定 Cloudflare Pages 原生 Git 构建
 * 3. 纯静态/构建产物在线直传（Direct Upload，不需构建直接上线）
 */
import type { CloudDeployRequest, DeployLogEvent } from '../shared/types.ts';
import {
  bindPagesCustomDomain,
  deployPagesMemoryFilesDirect,
  deployPagesWithGithubIntegration,
  ensureD1Database,
  ensureKvNamespace,
  ensurePagesProjectPrecreated,
  ensureR2Bucket,
  executeD1SqlViaApi,
  getWorkersSubdomain,
} from './cloudflare.ts';
import {
  fetchGithubStaticDirectoryFiles,
  fetchGithubTextFile,
  fetchLatestGithubWorkflowRun,
  parseGithubRepoInput,
  upsertGithubRepoFile,
  upsertGithubRepoSecret,
} from './github.ts';
import {
  assertSafeBranchName,
  assertSafeEnvKey,
  assertSafeRelativePath,
  assertSafeWorkflowCommand,
  assertValidCfTokenFormat,
  assertValidProjectName,
  yamlSafeString,
} from './security.ts';

/** 生成标准的 wrangler.jsonc 配置文本 */
function generateWranglerJsonc(params: {
  req: CloudDeployRequest;
  projectName: string;
  outputDir: string;
  kvMap: Record<string, string>;
  d1List: Array<{ binding: string; name: string; id: string }>;
  r2List: Array<{ binding: string; name: string }>;
}): string {
  const cfg: Record<string, unknown> = {
    $schema: 'node_modules/wrangler/config-schema.json',
    name: params.projectName,
    compatibility_date: params.req.compatibilityDate || '2025-11-04',
  };

  if (params.req.nodejsCompat) {
    cfg.compatibility_flags = ['nodejs_compat'];
  }

  if (params.req.target === 'workers') {
    cfg.main = params.req.workerEntry?.trim() || 'src/index.ts';
    if (params.outputDir && params.outputDir !== '.') {
      cfg.assets = {
        directory: params.outputDir,
        ...(params.req.assetsBinding ? { binding: params.req.assetsBinding } : {}),
        ...(params.req.enableSpaFallback ? { not_found_handling: 'single-page-application' } : {}),
      };
    }
    if (params.req.customDomain?.trim()) {
      cfg.routes = [
        {
          pattern: params.req.customDomain.trim().toLowerCase(),
          custom_domain: true,
        },
      ];
    }
  } else {
    cfg.pages_build_output_dir = params.outputDir || '.';
  }

  if (Object.keys(params.kvMap).length > 0) {
    cfg.kv_namespaces = Object.entries(params.kvMap).map(([binding, id]) => ({
      binding,
      id,
    }));
  }
  if (params.d1List.length > 0) {
    cfg.d1_databases = params.d1List.map((d) => ({
      binding: d.binding,
      database_name: d.name,
      database_id: d.id,
    }));
  }
  if (params.r2List.length > 0) {
    cfg.r2_buckets = params.r2List.map((r) => ({
      binding: r.binding,
      bucket_name: r.name,
    }));
  }

  const plainVars: Record<string, string> = {};
  for (const v of params.req.envVars) {
    if (!v.isSecret && v.key.trim()) {
      plainVars[assertSafeEnvKey(v.key)] = v.value;
    }
  }
  if (Object.keys(plainVars).length > 0) {
    cfg.vars = plainVars;
  }

  return `// 由 Aurora Launchpad 自动生成的标准 Cloudflare 配置\n${JSON.stringify(cfg, null, 2)}\n`;
}

/** 安全生成 GitHub Actions 工作流 YAML */
function generateGithubWorkflowYaml(params: {
  req: CloudDeployRequest;
  projectName: string;
  branch: string;
  outputDir: string;
  installCmd: string;
  buildCmd: string;
  d1List: Array<{ binding: string; name: string; id: string; schemaFile?: string }>;
}): string {
  const { req, projectName, branch, outputDir, installCmd, buildCmd, d1List } = params;

  const installBlock = installCmd
    ? `      - name: 安装项目依赖\n        run: ${installCmd}\n\n`
    : '';

  const d1MigrateSteps = d1List
    .filter((d) => Boolean(d.schemaFile))
    .map((d) => {
      const safeSchema = assertSafeRelativePath(d.schemaFile!, false);
      return `      - name: 初始化 D1 数据库 (${d.name})
        env:
          CLOUDFLARE_API_TOKEN: \${{ secrets.CLOUDFLARE_API_TOKEN }}
          CLOUDFLARE_ACCOUNT_ID: \${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
        run: npx --yes wrangler@4 d1 execute ${d.name} --remote --file=${safeSchema} --yes\n\n`;
    })
    .join('');

  const deployCmd =
    req.target === 'pages'
      ? `npx --yes wrangler@4 pages deploy ${JSON.stringify(outputDir || '.')} --project-name=${JSON.stringify(projectName)} --branch=${JSON.stringify(branch)}`
      : 'npx --yes wrangler@4 deploy';

  const secretKeys = req.envVars
    .filter((v) => v.isSecret && v.key.trim())
    .map((v) => assertSafeEnvKey(v.key));

  const secretSyncStep =
    req.target === 'workers' && secretKeys.length > 0
      ? `      - name: 同步 Worker 加密 Secrets
        env:
          CLOUDFLARE_API_TOKEN: \${{ secrets.CLOUDFLARE_API_TOKEN }}
          CLOUDFLARE_ACCOUNT_ID: \${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
${secretKeys.map((k) => `          ${k}: \${{ secrets.${k} }}`).join('\n')}
        run: node -e "const keys=${JSON.stringify(secretKeys)};const o={};for(const k of keys)o[k]=process.env[k]||'';process.stdout.write(JSON.stringify(o));" | npx --yes wrangler@4 secret bulk\n\n`
      : '';

  const buildEnvLines = req.envVars
    .filter((v) => v.key.trim())
    .map((v) => {
      const safeKey = assertSafeEnvKey(v.key);
      return `          ${safeKey}: \${{ secrets.${safeKey} }}`;
    })
    .join('\n');

  const buildEnvBlock =
    buildCmd && buildEnvLines ? `        env:\n${buildEnvLines}\n` : '';
  const buildBlockWithEnv = buildCmd
    ? `      - name: 构建项目产物\n${buildEnvBlock}        run: ${buildCmd}\n\n`
    : '';

  return `# 由 CF Launchpad 自动生成 — 推送代码即自动部署到 Cloudflare
name: Deploy to Cloudflare

on:
  push:
    branches:
      - ${yamlSafeString(branch)}
  workflow_dispatch:

jobs:
  deploy:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      deployments: write
    steps:
      - name: 检出仓库代码
        uses: actions/checkout@v4

      - name: 配置 Node.js
        uses: actions/setup-node@v4
        with:
          node-version: '22'

${installBlock}${buildBlockWithEnv}${d1MigrateSteps}      - name: 部署至 Cloudflare ${req.target === 'pages' ? 'Pages' : 'Workers'}
        env:
          CLOUDFLARE_API_TOKEN: \${{ secrets.CLOUDFLARE_API_TOKEN }}
          CLOUDFLARE_ACCOUNT_ID: \${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
        run: ${deployCmd}

${secretSyncStep}`;
}

/** 在单次请求生命周期内执行无状态云端部署并通过回调实时输出日志 */
export async function executeCloudDeployStream(
  req: CloudDeployRequest,
  onEvent: (ev: DeployLogEvent) => Promise<void>
): Promise<void> {
  let seq = 0;
  const emit = async (
    level: DeployLogEvent['level'],
    message: string,
    extra?: Partial<DeployLogEvent>
  ) => {
    seq += 1;
    await onEvent({
      seq,
      time: new Date().toISOString().slice(11, 19),
      level,
      message,
      ...extra,
    });
  };

  try {
    const cfToken = assertValidCfTokenFormat(req.cfToken);
    const cfAccountId = req.cfAccountId.trim();
    if (!cfAccountId) throw new Error('缺少 Cloudflare Account ID');

    const projectName = assertValidProjectName(req.projectName);
    const { owner, repo } = parseGithubRepoInput(req.githubRepo);
    const branch = assertSafeBranchName(req.githubBranch || 'main');
    const outputDir = assertSafeRelativePath(req.outputDir || '.', true);
    const installCmd = assertSafeWorkflowCommand(req.installCommand || '', '安装命令');
    const buildCmd = assertSafeWorkflowCommand(req.buildCommand || '', '构建命令');

    await emit('step', `开始部署 ${owner}/${repo} (${branch}) → 项目「${projectName}」`, {
      stage: '初始化',
    });

    // 1. 自动创建或复用 KV / D1 / R2 资源
    const kvMap: Record<string, string> = {};
    for (const kv of req.kvBindings) {
      if (kv.namespaceId && !kv.autoCreate) {
        kvMap[kv.binding] = kv.namespaceId;
      } else {
        const res = await ensureKvNamespace(cfToken, cfAccountId, kv.namespaceTitle);
        kvMap[kv.binding] = res.id;
        await emit(
          'info',
          `KV ${kv.binding}：${res.reused ? '已复用' : '已新建'}「${res.title}」(${res.id.slice(0, 8)}...)`
        );
      }
    }

    const d1List: Array<{ binding: string; name: string; id: string; schemaFile?: string }> = [];
    const d1Map: Record<string, string> = {};
    for (const d1 of req.d1Bindings) {
      let id = d1.databaseId;
      if (!id || d1.autoCreate) {
        const res = await ensureD1Database(cfToken, cfAccountId, d1.databaseName);
        id = res.id;
        await emit(
          'info',
          `D1 ${d1.binding}：${res.reused ? '已复用' : '已新建'}「${res.name}」(${id.slice(0, 8)}...)`
        );
      }
      d1Map[d1.binding] = id;
      d1List.push({
        binding: d1.binding,
        name: d1.databaseName,
        id,
        schemaFile: d1.schemaFile,
      });
    }

    const r2List: Array<{ binding: string; name: string }> = [];
    const r2Map: Record<string, string> = {};
    for (const r2 of req.r2Bindings) {
      const res = r2.autoCreate
        ? await ensureR2Bucket(cfToken, cfAccountId, r2.bucketName)
        : { name: r2.bucketName, reused: true };
      r2Map[r2.binding] = res.name;
      r2List.push({ binding: r2.binding, name: res.name });
      await emit('info', `R2 ${r2.binding}：${res.reused ? '已复用' : '已新建'}「${res.name}」`);
    }

    let primaryUrl = '';
    let pagesDevUrl = '';
    let customDomainUrl = '';
    let actionsUrl = '';
    let actionsRunUrl = '';

    // 2. 模式一：自动注入 GitHub Actions CI/CD
    if (req.deployMode === 'github_actions') {
      const ghToken = req.githubToken?.trim();
      if (!ghToken) {
        throw new Error('「自动注入 GitHub Actions」需要在账号配置中绑定 GitHub Token');
      }

      await emit('step', '正在加密写入 CLOUDFLARE_API_TOKEN 与环境变量 Secrets...', {
        stage: '写入 Secrets',
      });
      await upsertGithubRepoSecret({
        token: ghToken,
        owner,
        repo,
        secretName: 'CLOUDFLARE_API_TOKEN',
        secretValue: cfToken,
      });
      await upsertGithubRepoSecret({
        token: ghToken,
        owner,
        repo,
        secretName: 'CLOUDFLARE_ACCOUNT_ID',
        secretValue: cfAccountId,
      });
      for (const item of req.envVars) {
        if (item.key.trim() && item.value) {
          await upsertGithubRepoSecret({
            token: ghToken,
            owner,
            repo,
            secretName: assertSafeEnvKey(item.key),
            secretValue: item.value,
          });
        }
      }
      await emit('info', '已安全加密写入所有 GitHub Actions Secrets');

      if (req.target === 'workers' || req.writeWranglerFile) {
        await emit('step', '正在提交回填好绑定 ID 的 wrangler.jsonc...', {
          stage: '生成配置',
        });
        const wranglerContent = generateWranglerJsonc({
          req,
          projectName,
          outputDir,
          kvMap,
          d1List,
          r2List,
        });
        await upsertGithubRepoFile({
          token: ghToken,
          owner,
          repo,
          branch,
          filePath: 'wrangler.jsonc',
          content: wranglerContent,
          commitMessage: 'chore: update wrangler.jsonc via Aurora Launchpad',
        });
      }

      await emit('step', '正在提交 .github/workflows/deploy-cloudflare.yml...', {
        stage: '注入工作流',
      });
      const yaml = generateGithubWorkflowYaml({
        req,
        projectName,
        branch,
        outputDir,
        installCmd,
        buildCmd,
        d1List,
      });
      await upsertGithubRepoFile({
        token: ghToken,
        owner,
        repo,
        branch,
        filePath: '.github/workflows/deploy-cloudflare.yml',
        content: yaml,
        commitMessage: 'ci: setup Cloudflare auto-deploy workflow via Aurora Launchpad',
      });

      actionsUrl = `https://github.com/${owner}/${repo}/actions`;
      await emit('info', '工作流已推送，正在查询最新触发的 Actions 运行记录...');
      await new Promise((r) => setTimeout(r, 1800));
      try {
        const latestRun = await fetchLatestGithubWorkflowRun({
          owner,
          repo,
          token: ghToken,
        });
        if (latestRun) {
          actionsRunUrl = latestRun.htmlUrl;
          await emit('info', `GitHub Actions 已触发（状态：${latestRun.status}）`);
        }
      } catch {
        // 忽略即时查询延迟
      }

      if (req.target === 'pages') {
        pagesDevUrl = `https://${projectName}.pages.dev`;
        await ensurePagesProjectPrecreated({
          token: cfToken,
          accountId: cfAccountId,
          projectName,
          branch,
          compatibilityDate: req.compatibilityDate,
          nodejsCompat: req.nodejsCompat,
          envVars: req.envVars,
          kvMap,
          d1Map,
          r2Map,
        });
        if (req.customDomain?.trim()) {
          const domainRes = await bindPagesCustomDomain({
            token: cfToken,
            accountId: cfAccountId,
            projectName,
            pagesDevDomain: `${projectName}.pages.dev`,
            customDomain: req.customDomain,
            zoneId: req.zoneId,
            waitForSsl: false,
            onLog: async (m) => {
              await emit('info', m);
            },
          });
          customDomainUrl = domainRes.domainUrl;
          primaryUrl = customDomainUrl;
        } else {
          primaryUrl = pagesDevUrl;
        }
      } else if (req.customDomain?.trim()) {
        primaryUrl = `https://${req.customDomain.trim().toLowerCase()}`;
      } else {
        const workersSubdomain = await getWorkersSubdomain(cfToken, cfAccountId);
        primaryUrl = workersSubdomain
          ? `https://${projectName}.${workersSubdomain}.workers.dev`
          : `https://${projectName}.workers.dev`;
      }
    }
    // 3. 模式二：绑定 Cloudflare Pages 原生 Git 构建
    else if (req.deployMode === 'cf_git') {
      if (req.target !== 'pages') {
        throw new Error('Cloudflare 原生 Git API 绑定仅适用于 Pages 项目；纯 Worker 若需原生 Git 请在 CF Workers 后台连接仓库（或选用 GitHub Actions 模式）');
      }

      // 若存在 D1 schema.sql，先通过 Cloudflare D1 API 直接在云端建表初始化
      for (const d1 of d1List) {
        if (d1.schemaFile) {
          const sql = await fetchGithubTextFile({
            owner,
            repo,
            branch,
            filePath: d1.schemaFile,
            token: req.githubToken,
          });
          if (sql) {
            await emit('step', `正在通过 D1 API 执行初始化脚本 ${d1.schemaFile}...`, {
              stage: '初始化 D1',
            });
            try {
              await executeD1SqlViaApi(cfToken, cfAccountId, d1.id, sql);
              await emit('info', `D1 数据库「${d1.name}」表结构初始化完成`);
            } catch (err) {
              await emit(
                'warn',
                `D1 脚本执行提示（若表已存在可忽略）：${err instanceof Error ? err.message : String(err)}`
              );
            }
          }
        }
      }

      await emit('step', `正在关联 GitHub 仓库 ${owner}/${repo} 到 Cloudflare Pages 并注入 KV/D1/R2 绑定...`, {
        stage: '绑定 Git',
      });
      const res = await deployPagesWithGithubIntegration({
        token: cfToken,
        accountId: cfAccountId,
        projectName,
        owner,
        repo,
        branch,
        buildCommand: buildCmd,
        outputDir,
        compatibilityDate: req.compatibilityDate,
        nodejsCompat: req.nodejsCompat,
        envVars: req.envVars,
        kvMap,
        d1Map,
        r2Map,
      });
      pagesDevUrl = `https://${res.pagesDevDomain}`;
      primaryUrl = pagesDevUrl;
      await emit('success', `已关联 Cloudflare Git 自动构建：${pagesDevUrl}`);

      if (req.customDomain?.trim()) {
        await emit('step', `正在配置自定义域名 ${req.customDomain}...`, {
          stage: '绑定域名',
        });
        const domainRes = await bindPagesCustomDomain({
          token: cfToken,
          accountId: cfAccountId,
          projectName,
          pagesDevDomain: res.pagesDevDomain,
          customDomain: req.customDomain,
          zoneId: req.zoneId,
          waitForSsl: req.waitForSsl,
          onLog: async (m) => {
            await emit('info', m);
          },
        });
        customDomainUrl = domainRes.domainUrl;
        primaryUrl = customDomainUrl;
      }
    }
    // 4. 模式三：纯静态/仓库已有产物在线内存直传
    else {
      if (req.target !== 'pages') {
        throw new Error('「纯静态/产物直传」仅适用于 Pages 静态站点或含 _worker.js 的项目');
      }
      await emit('step', `正在通过 GitHub API 拉取 ${owner}/${repo} (${branch}) 文件...`, {
        stage: '拉取静态资源',
      });
      const files = await fetchGithubStaticDirectoryFiles({
        owner,
        repo,
        branch,
        targetDir: outputDir,
        token: req.githubToken,
        onProgress: async (m) => {
          await emit('info', m);
        },
      });

      await emit('step', `正在直传 ${files.length} 个文件至 Cloudflare Pages...`, {
        stage: '上传部署',
      });
      const deployRes = await deployPagesMemoryFilesDirect({
        token: cfToken,
        accountId: cfAccountId,
        projectName,
        branch,
        files,
        compatibilityDate: req.compatibilityDate,
        nodejsCompat: req.nodejsCompat,
        enableStaticRoutes: req.enableStaticRoutes,
        envVars: req.envVars,
        kvMap,
        d1Map,
        r2Map,
        onLog: async (m) => {
          await emit('info', m);
        },
      });
      pagesDevUrl = `https://${deployRes.pagesDevDomain}`;
      primaryUrl = pagesDevUrl;
      await emit('success', `Direct Upload 部署成功！默认地址：${pagesDevUrl}`);

      if (req.customDomain?.trim()) {
        await emit('step', `正在配置自定义域名 ${req.customDomain}...`, {
          stage: '绑定域名',
        });
        const domainRes = await bindPagesCustomDomain({
          token: cfToken,
          accountId: cfAccountId,
          projectName,
          pagesDevDomain: deployRes.pagesDevDomain,
          customDomain: req.customDomain,
          zoneId: req.zoneId,
          waitForSsl: req.waitForSsl,
          onLog: async (m) => {
            await emit('info', m);
          },
        });
        customDomainUrl = domainRes.domainUrl;
        primaryUrl = customDomainUrl;
      }
    }

    await emit('success', `部署流程执行完毕！`, {
      stage: '完成',
      done: true,
      result: {
        success: true,
        primaryUrl,
        pagesDevUrl: pagesDevUrl || undefined,
        customDomainUrl: customDomainUrl || undefined,
        actionsUrl: actionsUrl || undefined,
        actionsRunUrl: actionsRunUrl || undefined,
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await emit('error', `部署失败：${msg}`, {
      stage: '失败',
      done: true,
      result: {
        success: false,
        error: msg,
      },
    });
  }
}

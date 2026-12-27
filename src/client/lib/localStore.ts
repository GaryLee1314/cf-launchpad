/**
 * 浏览器本地持久化存储（localStorage）
 * 所有 Cloudflare / GitHub Token 与项目台账仅保存在用户当前浏览器本地，服务端不做任何持久化。
 */
import type {
  CfProfileLocal,
  DeployedProjectRecord,
  GithubProfileLocal,
} from '../../shared/types.ts';

const STORAGE_KEY_CF = 'aurora_launchpad_cf_profiles_v1';
const STORAGE_KEY_GH = 'aurora_launchpad_gh_profile_v1';
const STORAGE_KEY_PROJECTS = 'aurora_launchpad_projects_v1';
const STORAGE_KEY_RECENT_REPOS = 'cf_launchpad_recent_repos_v1';

/** 掩码脱敏显示 Token */
export function maskTokenDisplay(token: string): string {
  const clean = token.trim();
  if (clean.length <= 10) return '****';
  return `${clean.slice(0, 4)}...${clean.slice(-4)}`;
}

/** 读取 Cloudflare 账号列表 */
export function loadCfProfiles(): CfProfileLocal[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_CF);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? (parsed as CfProfileLocal[]) : [];
  } catch {
    return [];
  }
}

/** 保存或更新 Cloudflare 账号 */
export function saveCfProfileLocal(profile: CfProfileLocal): CfProfileLocal[] {
  const list = loadCfProfiles();
  const idx = list.findIndex(
    (p) => p.id === profile.id || p.accountId === profile.accountId
  );
  if (idx >= 0) {
    profile.id = list[idx].id;
    list[idx] = profile;
  } else {
    list.push(profile);
  }
  localStorage.setItem(STORAGE_KEY_CF, JSON.stringify(list));
  return list;
}

/** 删除 Cloudflare 账号 */
export function removeCfProfileLocal(id: string): CfProfileLocal[] {
  const next = loadCfProfiles().filter((p) => p.id !== id);
  localStorage.setItem(STORAGE_KEY_CF, JSON.stringify(next));
  return next;
}

/** 读取 GitHub 账号信息 */
export function loadGithubProfile(): GithubProfileLocal | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_GH);
    return raw ? (JSON.parse(raw) as GithubProfileLocal) : null;
  } catch {
    return null;
  }
}

/** 保存 GitHub 账号信息 */
export function saveGithubProfileLocal(profile: GithubProfileLocal): GithubProfileLocal {
  localStorage.setItem(STORAGE_KEY_GH, JSON.stringify(profile));
  return profile;
}

/** 清除 GitHub 账号信息 */
export function removeGithubProfileLocal(): void {
  localStorage.removeItem(STORAGE_KEY_GH);
}

/** 读取已部署项目台账 */
export function loadDeployedProjects(): DeployedProjectRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PROJECTS);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    if (!Array.isArray(parsed)) return [];
    return (parsed as DeployedProjectRecord[]).sort(
      (a, b) => new Date(b.lastDeployedAt).getTime() - new Date(a.lastDeployedAt).getTime()
    );
  } catch {
    return [];
  }
}

/** 保存或更新项目台账 */
export function upsertDeployedProjectLocal(
  record: DeployedProjectRecord
): DeployedProjectRecord[] {
  const list = loadDeployedProjects();
  const idx = list.findIndex(
    (p) =>
      p.id === record.id ||
      (p.projectName === record.projectName && p.cfProfileId === record.cfProfileId)
  );
  if (idx >= 0) {
    record.id = list[idx].id;
    list[idx] = record;
  } else {
    list.push(record);
  }
  localStorage.setItem(STORAGE_KEY_PROJECTS, JSON.stringify(list));
  return loadDeployedProjects();
}

/** 删除项目台账 */
export function removeDeployedProjectLocal(id: string): DeployedProjectRecord[] {
  const next = loadDeployedProjects().filter((p) => p.id !== id);
  localStorage.setItem(STORAGE_KEY_PROJECTS, JSON.stringify(next));
  return next;
}

/** 读取最近识别过的仓库记录 */
export function loadRecentRepos(): string[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_RECENT_REPOS);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? (parsed.filter((s) => typeof s === 'string') as string[]) : [];
  } catch {
    return [];
  }
}

/** 记录最近识别过的仓库（最多保留 5 个） */
export function pushRecentRepo(fullName: string): string[] {
  const clean = fullName.trim();
  if (!clean) return loadRecentRepos();
  const next = [clean, ...loadRecentRepos().filter((r) => r !== clean)].slice(0, 5);
  localStorage.setItem(STORAGE_KEY_RECENT_REPOS, JSON.stringify(next));
  return next;
}

/** 导出当前浏览器的全部配置备份 JSON */
export function exportBrowserBackupJson(): string {
  return JSON.stringify(
    {
      app: 'cf-launchpad',
      version: 1,
      exportedAt: new Date().toISOString(),
      cfProfiles: loadCfProfiles(),
      githubProfile: loadGithubProfile(),
      projects: loadDeployedProjects(),
    },
    null,
    2
  );
}

/** 从备份 JSON 恢复配置 */
export function importBrowserBackupJson(rawText: string): {
  cfCount: number;
  hasGithub: boolean;
  projectCount: number;
} {
  const parsed = JSON.parse(rawText) as {
    app?: string;
    cfProfiles?: CfProfileLocal[];
    githubProfile?: GithubProfileLocal | null;
    projects?: DeployedProjectRecord[];
  };
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('备份文件格式无效');
  }

  let cfCount = 0;
  if (Array.isArray(parsed.cfProfiles)) {
    for (const item of parsed.cfProfiles) {
      if (item && item.token && item.accountId) {
        saveCfProfileLocal(item);
        cfCount += 1;
      }
    }
  }

  let hasGithub = false;
  if (parsed.githubProfile && parsed.githubProfile.token && parsed.githubProfile.username) {
    saveGithubProfileLocal(parsed.githubProfile);
    hasGithub = true;
  }

  let projectCount = 0;
  if (Array.isArray(parsed.projects)) {
    for (const prj of parsed.projects) {
      if (prj && prj.projectName && prj.githubRepo) {
        upsertDeployedProjectLocal(prj);
        projectCount += 1;
      }
    }
  }

  return { cfCount, hasGithub, projectCount };
}

/** 清空浏览器中保存的所有凭证与台账 */
export function clearAllBrowserData(): void {
  localStorage.removeItem(STORAGE_KEY_CF);
  localStorage.removeItem(STORAGE_KEY_GH);
  localStorage.removeItem(STORAGE_KEY_PROJECTS);
  localStorage.removeItem(STORAGE_KEY_RECENT_REPOS);
}

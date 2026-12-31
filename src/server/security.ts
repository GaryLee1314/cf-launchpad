/**
 * Web 标准编解码、输入安全校验、同源 CORS 防护与轻量速率限制模块
 * 100% 仅依赖 Web 标准 API，完全兼容 Cloudflare Workers 边缘运行时。
 */
import type { Context, MiddlewareHandler } from 'hono';

/** 纯 Web 标准：Uint8Array 转 Base64（分块处理防止大数组展开栈溢出） */
export function encodeBase64Bytes(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

/** 纯 Web 标准：UTF-8 文本转 Base64 */
export function encodeBase64Utf8(text: string): string {
  return encodeBase64Bytes(new TextEncoder().encode(text));
}

/** 纯 Web 标准：Base64 转 Uint8Array */
export function decodeBase64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** 纯 Web 标准：Base64 转 UTF-8 文本 */
export function decodeBase64Utf8(base64: string): string {
  return new TextDecoder().decode(decodeBase64ToBytes(base64));
}

/** 安全错误类 */
export class ValidationError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'ValidationError';
    this.status = status;
  }
}

/** 校验并规范化 Cloudflare 项目名 */
export function assertValidProjectName(raw: string): string {
  const cleaned = raw.trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9-]{0,56}[a-z0-9])?$/.test(cleaned)) {
    throw new ValidationError(
      '项目名称仅允许小写字母、数字和连字符（不能以连字符开头或结尾，长度 1-58）'
    );
  }
  return cleaned;
}

/** 校验 Git 分支名（防止参数注入与换行破坏 YAML） */
export function assertSafeBranchName(raw: string): string {
  const branch = raw.trim();
  if (
    !branch ||
    branch.startsWith('-') ||
    branch.includes('..') ||
    /[\r\n\0\s~^:?*[\]\\]/.test(branch)
  ) {
    throw new ValidationError('分支名称包含非法字符');
  }
  return branch;
}

/** 校验相对目录或文件路径（防止路径穿越与空字节） */
export function assertSafeRelativePath(raw: string, allowDot = true): string {
  const normalized = raw.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!normalized || normalized === '.') {
    if (allowDot) return '.';
    throw new ValidationError('路径不能为空');
  }
  if (/[\r\n\0]/.test(normalized)) {
    throw new ValidationError('路径包含非法控制字符');
  }
  const segments = normalized.split('/');
  if (segments.some((s) => !s || s === '.' || s === '..')) {
    throw new ValidationError(`路径中不允许包含越界片段: ${raw}`);
  }
  return normalized;
}

/** 校验用于写入 GitHub Actions YAML 的命令行字符串（严禁换行/控制字符防止 YAML 注入） */
export function assertSafeWorkflowCommand(raw: string, label: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/[\r\n\0]/.test(trimmed) || trimmed.length > 240) {
    throw new ValidationError(`${label} 包含非法换行或超出长度限制`);
  }
  return trimmed;
}

/** 校验环境变量名 */
export function assertSafeEnvKey(raw: string): string {
  const key = raw.trim();
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(key)) {
    throw new ValidationError(`非法的环境变量名: ${raw}`);
  }
  return key;
}

/** 安全格式化 YAML 单行字符串标量 */
export function yamlSafeString(value: string): string {
  return JSON.stringify(value.replace(/[\r\n\0]/g, ' '));
}

/** 校验 Bearer 凭证基本格式（防止注入 HTTP 头） */
function assertSafeBearerCredential(
  raw: string,
  maxLength: number,
  errorMsg: string
): string {
  const clean = raw.trim();
  if (!clean || clean.length < 20 || clean.length > maxLength || /[\r\n\s]/.test(clean)) {
    throw new ValidationError(errorMsg);
  }
  return clean;
}

/** 校验 Cloudflare API Token 基本格式（防止注入 HTTP 头） */
export function assertValidCfTokenFormat(token: string): string {
  return assertSafeBearerCredential(token, 256, 'Cloudflare API Token 格式不正确');
}

/** 校验 Cloudflare Pages 上传临时 JWT 格式（JWT 长度通常超过 256 字符） */
export function assertValidUploadJwtFormat(jwt: string): string {
  return assertSafeBearerCredential(jwt, 4096, 'Cloudflare Pages 上传凭证 JWT 格式不正确');
}

/** 校验探活 URL 必须为公网标准 HTTPS 域名（防 SSRF 访问内网） */
export function assertSafePublicHttpsUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new ValidationError('无效的目标 URL');
  }
  if (parsed.protocol !== 'https:' || parsed.port) {
    throw new ValidationError('仅允许探测标准 443 端口的 HTTPS 公网地址');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) ||
    /^[0-9.:[\]]+$/.test(host)
  ) {
    throw new ValidationError('禁止探测内网或 IP 地址');
  }
  return parsed.toString();
}

/** 解析允许的 CORS 白名单 */
function parseAllowedOrigins(envObj?: { ALLOWED_ORIGINS?: string }): Set<string> {
  const raw = envObj?.ALLOWED_ORIGINS || '';
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

/** 安全响应头、同源校验与防跨站 CSRF 中间件 */
export function createSecurityMiddleware(): MiddlewareHandler {
  return async (c, next) => {
    // 禁止被第三方 iframe 嵌套与 MIME 嗅探
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('X-Frame-Options', 'DENY');
    c.header('Referrer-Policy', 'strict-origin-when-cross-origin');
    c.header('Cache-Control', 'no-store');

    const reqOrigin = c.req.header('origin');
    const url = new URL(c.req.url);
    const allowedOrigins = parseAllowedOrigins(
      (c.env as { ALLOWED_ORIGINS?: string } | undefined) || undefined
    );

    const isAllowedOrigin =
      !reqOrigin ||
      reqOrigin === url.origin ||
      allowedOrigins.has(reqOrigin);

    if (!isAllowedOrigin) {
      return c.json({ ok: false, error: '拒绝未授权的跨域请求' }, 403);
    }

    if (reqOrigin && allowedOrigins.has(reqOrigin)) {
      c.header('Access-Control-Allow-Origin', reqOrigin);
      c.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      c.header('Access-Control-Allow-Headers', 'Content-Type');
      c.header('Vary', 'Origin');
    }

    if (c.req.method === 'OPTIONS') {
      return c.body(null, 204);
    }

    // 针对所有 POST 请求强制要求 application/json，阻断浏览器 text/plain 或表单 no-cors CSRF
    if (c.req.method === 'POST') {
      const contentType = (c.req.header('content-type') || '').toLowerCase();
      if (!contentType.includes('application/json')) {
        return c.json({ ok: false, error: '仅接受 application/json 请求' }, 415);
      }
    }

    await next();
  };
}

/** 轻量内存滑动窗口限流中间件（按客户端 IP） */
const rateBuckets = new Map<string, number[]>();

export function createRateLimitMiddleware(maxRequests = 40, windowMs = 60_000): MiddlewareHandler {
  return async (c: Context, next) => {
    const ip =
      c.req.header('cf-connecting-ip') ||
      c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
      'local';
    const now = Date.now();
    const history = (rateBuckets.get(ip) || []).filter((ts) => now - ts < windowMs);
    if (history.length >= maxRequests) {
      return c.json({ ok: false, error: '操作过于频繁，请稍后再试' }, 429);
    }
    history.push(now);
    rateBuckets.set(ip, history);

    // 防止内存 Map 无限膨胀
    if (rateBuckets.size > 2000) {
      for (const [key, list] of rateBuckets) {
        if (list.every((ts) => now - ts >= windowMs)) {
          rateBuckets.delete(key);
        }
      }
    }

    await next();
  };
}

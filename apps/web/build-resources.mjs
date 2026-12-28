/**
 * Next.js 生产构建期资源自适应护栏
 *
 * 同时供 apps/web/Dockerfile（构建前 CLI 预注入父进程 NODE_OPTIONS）
 * 与 apps/web/next.config.mjs（PHASE_PRODUCTION_BUILD 阶段钳制并发及裸机子进程兜底）复用。
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BYTES_PER_MB = 1024 * 1024;

// 构建期内存资源分档阈值与推荐 V8 老生代堆上限（MB）
const LOW_MEM_THRESHOLD_MB = 2560; // ≤ 2.5 GB（如 1C2G / 2C2G）
const MID_MEM_THRESHOLD_MB = 4608; // ≤ 4.5 GB（如 2C4G）
const LOW_MEM_HEAP_MB = 1280;
const MID_MEM_HEAP_MB = 2048;

const MAX_OLD_SPACE_SIZE_REGEX = /(?:^|\s)--max[-_]old[-_]space[-_]size(?:=|\s|$)/;

/**
 * 读取当前环境（优先容器 cgroup v1/v2 限制，回退宿主机物理内存）的有效内存上限（MB）
 * @returns {number}
 */
export function getEffectiveTotalMemoryMB() {
  let limitBytes = os.totalmem();

  // 优先调用 Node 22+ 原生 libuv cgroup 探测（自动解析 /proc/self/cgroup 遍历 v1/v2 层级，兼容 --cgroupns=host）
  if (typeof process.constrainedMemory === 'function') {
    const constrained = process.constrainedMemory();
    if (
      Number.isFinite(constrained) &&
      constrained > 0 &&
      constrained < limitBytes
    ) {
      return Math.floor(constrained / BYTES_PER_MB);
    }
  }

  const cgroupPaths = [
    '/sys/fs/cgroup/memory.max',
    '/sys/fs/cgroup/memory/memory.limit_in_bytes',
  ];
  for (const cgPath of cgroupPaths) {
    try {
      const raw = fs.readFileSync(cgPath, 'utf8').trim();
      if (raw && raw !== 'max') {
        const parsed = Number.parseInt(raw, 10);
        if (Number.isFinite(parsed) && parsed > 0 && parsed < limitBytes) {
          limitBytes = parsed;
        }
      }
    } catch {
      // 非 Linux 或无对应 cgroup 文件时回退 os.totalmem()
    }
  }

  return Math.floor(limitBytes / BYTES_PER_MB);
}

/**
 * 根据当前有效内存与环境变量计算生产构建期推荐的并发数与 NODE_OPTIONS
 * @param {NodeJS.ProcessEnv} [env]
 */
export function resolveBuildResources(env = process.env) {
  const effectiveMemMB = getEffectiveTotalMemoryMB();
  const availableParallelism =
    typeof os.availableParallelism === 'function'
      ? os.availableParallelism()
      : os.cpus().length;
  const requestedBuildCpus = Number.parseInt(env.NEXT_BUILD_CPUS || '', 10);

  // 2C2G 等低配机上传入 NEXT_BUILD_CPUS=2 反而会把 Next.js 默认的 (cores - 1 = 1) 翻倍为 2；
  // 将并发上限钳制在不超过 availableParallelism - 1，且 ≤2.5GB 内存环境强制回落单并发。
  const maxSafeCpus =
    effectiveMemMB <= LOW_MEM_THRESHOLD_MB
      ? 1
      : Math.max(1, availableParallelism - 1);
  const effectiveBuildCpus =
    Number.isInteger(requestedBuildCpus) && requestedBuildCpus > 0
      ? Math.min(requestedBuildCpus, maxSafeCpus)
      : effectiveMemMB <= LOW_MEM_THRESHOLD_MB
        ? 1
        : null;

  const recommendedHeapMB =
    effectiveMemMB <= LOW_MEM_THRESHOLD_MB
      ? LOW_MEM_HEAP_MB
      : effectiveMemMB <= MID_MEM_THRESHOLD_MB
        ? MID_MEM_HEAP_MB
        : 0;

  const currentNodeOptions = (env.NODE_OPTIONS || '').trim();
  const hasExplicitHeapLimit = MAX_OLD_SPACE_SIZE_REGEX.test(currentNodeOptions);
  const nextNodeOptions =
    !hasExplicitHeapLimit && recommendedHeapMB > 0
      ? [currentNodeOptions, `--max-old-space-size=${recommendedHeapMB}`]
          .filter(Boolean)
          .join(' ')
      : null;

  return {
    effectiveMemMB,
    effectiveBuildCpus,
    recommendedHeapMB,
    nextNodeOptions,
  };
}

/**
 * 在 PHASE_PRODUCTION_BUILD 阶段应用构建资源护栏（裸机未经过 Dockerfile 预注入时为构建子进程兜底）
 * @param {NodeJS.ProcessEnv} [env]
 */
export function applyBuildResourceGuardrails(env = process.env) {
  const resources = resolveBuildResources(env);
  if (
    resources.nextNodeOptions &&
    !env.IS_NEXT_WORKER &&
    !env.NEXT_PRIVATE_BUILD_WORKER
  ) {
    env.NODE_OPTIONS = resources.nextNodeOptions;
  }
  return resources;
}

const isDirectExecution =
  process.argv[1] &&
  path.normalize(fileURLToPath(import.meta.url)) ===
    path.normalize(process.argv[1]);

if (isDirectExecution && process.argv.includes('--print-node-options')) {
  const { nextNodeOptions } = resolveBuildResources(process.env);
  if (nextNodeOptions) {
    process.stdout.write(nextNodeOptions);
  }
}

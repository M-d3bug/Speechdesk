import type {DeviceProfile} from '../types';
import {deriveDeviceProfile} from '../utils/routing';

export async function detectDeviceProfile(): Promise<DeviceProfile> {
  const ramGB = (navigator as unknown as {deviceMemory?: number}).deviceMemory ?? 4;
  let hasWebGPU = false;
  let hasWebGPUFp16 = false;

  if ('gpu' in navigator) {
    try {
      const gpu = (
        navigator as unknown as {
          gpu: {
            requestAdapter: (opts?: {
              powerPreference?: 'high-performance' | 'low-power';
            }) => Promise<{features?: {has?: (f: string) => boolean}} | null>;
          };
        }
      ).gpu;
      const adapter =
        (await gpu.requestAdapter({powerPreference: 'high-performance'})) ??
        (await gpu.requestAdapter());
      hasWebGPU = Boolean(adapter);
      hasWebGPUFp16 = Boolean(adapter?.features?.has?.('shader-f16'));
    } catch {
      hasWebGPU = false;
      hasWebGPUFp16 = false;
    }
  }

  const isolated = Boolean(typeof self !== 'undefined' && self.crossOriginIsolated);
  const hwThreads = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
  const threads = isolated ? Math.min(8, hwThreads) : 1;

  return deriveDeviceProfile(ramGB, hasWebGPU, hasWebGPUFp16, threads, isolated);
}

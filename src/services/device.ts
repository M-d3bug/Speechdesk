import type {DeviceProfile} from '../types';
import {computeWorkerThreads, deriveDeviceProfile} from '../utils/routing';

export function isMobileDevice(): boolean {
  const nav = navigator as unknown as {userAgentData?: {mobile?: boolean}; userAgent?: string};
  const agent = nav.userAgent ?? '';
  if (nav.userAgentData?.mobile || /Android|iPhone|iPad|iPod/i.test(agent)) return true;
  // iPads, and phones showing the "desktop site", call themselves a computer
  return !/Windows|CrOS/.test(agent) && navigator.maxTouchPoints > 1 && matchMedia('(pointer: coarse)').matches;
}

export async function detectDeviceProfile(): Promise<DeviceProfile> {
  const nav = navigator as unknown as {
    deviceMemory?: number;
    hardwareConcurrency?: number;
  };
  const isMobile = isMobileDevice();
  const ramGB = nav.deviceMemory ?? (isMobile ? 4 : 8);
  let hasWebGPU = false;
  let hasWebGPUFp16 = false;
  let gpuVendor: string | undefined;

  if ('gpu' in navigator) {
    try {
      const gpu = (
        navigator as unknown as {
          gpu: {
            requestAdapter: (opts?: {
              powerPreference?: 'high-performance' | 'low-power';
            }) => Promise<{
              features?: {has?: (f: string) => boolean};
              info?: {vendor?: string};
            } | null>;
          };
        }
      ).gpu;
      const adapter =
        (await gpu.requestAdapter({powerPreference: 'high-performance'})) ??
        (await gpu.requestAdapter());
      hasWebGPU = Boolean(adapter);
      hasWebGPUFp16 = Boolean(adapter?.features?.has?.('shader-f16'));
      gpuVendor = adapter?.info?.vendor;
    } catch {
      hasWebGPU = false;
      hasWebGPUFp16 = false;
    }
  }

  const isolated = Boolean(typeof self !== 'undefined' && self.crossOriginIsolated);
  const hwThreads = typeof navigator !== 'undefined' ? nav.hardwareConcurrency || 4 : 4;
  const threads = computeWorkerThreads(hwThreads, isolated, 16);

  return {...deriveDeviceProfile(ramGB, hasWebGPU, hasWebGPUFp16, threads, isolated, isMobile), gpuVendor};
}

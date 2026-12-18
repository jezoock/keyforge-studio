import { isTauri } from './runtime.js';
import { createTauriPlatformAdapter } from './tauri-adapter.js';
import type { PlatformBridge } from './types.js';
import { createWebPlatformAdapter } from './web-adapter.js';

let cachedBridge: PlatformBridge | null = null;

export function getPlatformBridge(): PlatformBridge {
  const expectedRuntime = isTauri() ? 'tauri' : 'web';
  if (cachedBridge && cachedBridge.runtime === expectedRuntime) {
    return cachedBridge;
  }

  cachedBridge =
    expectedRuntime === 'tauri' ? createTauriPlatformAdapter() : createWebPlatformAdapter();
  return cachedBridge;
}

export function resetPlatformBridge(): void {
  cachedBridge = null;
}

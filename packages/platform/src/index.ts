export { getPlatformBridge, resetPlatformBridge } from './bridge.js';
export { isTauri } from './runtime.js';
export { createNamespacedSecretStore } from './secret-store.js';
export {
  createTauriPlatformAdapter,
  type TauriAdapterDeps,
  type TauriDialogFilter,
} from './tauri-adapter.js';
export type {
  LocalAutorouterEngine,
  LocalToolExecResult,
  LocalToolsStatus,
  PickedTextFile,
  PickTextFileOptions,
  PlatformBridge,
  PlatformRuntime,
  SaveFileOptions,
  SaveFileResult,
  SecretStore,
} from './types.js';
export { createWebPlatformAdapter } from './web-adapter.js';

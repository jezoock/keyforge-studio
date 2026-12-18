import type { SecretStore } from './types.js';

const DEFAULT_NAMESPACE = 'keyforge:secret:';

function getSafeLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function createNamespacedSecretStore(namespace: string = DEFAULT_NAMESPACE): SecretStore {
  const memoryFallback = new Map<string, string>();

  return {
    async get(key: string): Promise<string | null> {
      const namespacedKey = `${namespace}${key}`;
      const storage = getSafeLocalStorage();
      if (storage) {
        try {
          return storage.getItem(namespacedKey);
        } catch {
          return memoryFallback.get(namespacedKey) ?? null;
        }
      }
      return memoryFallback.get(namespacedKey) ?? null;
    },

    async set(key: string, value: string): Promise<void> {
      const namespacedKey = `${namespace}${key}`;
      const storage = getSafeLocalStorage();
      if (storage) {
        try {
          storage.setItem(namespacedKey, value);
          return;
        } catch {
          memoryFallback.set(namespacedKey, value);
          return;
        }
      }
      memoryFallback.set(namespacedKey, value);
    },

    async remove(key: string): Promise<void> {
      const namespacedKey = `${namespace}${key}`;
      const storage = getSafeLocalStorage();
      if (storage) {
        try {
          storage.removeItem(namespacedKey);
          return;
        } catch {
          memoryFallback.delete(namespacedKey);
          return;
        }
      }
      memoryFallback.delete(namespacedKey);
    },
  };
}

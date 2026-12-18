import * as StencilCore from '@stencil/core';
import { createObservableMap, type ObservableMap } from '@stencil/store';

interface StencilRuntimeHooks {
  getRenderingRef?: () => object | undefined;
  forceUpdate?: (ref: unknown) => boolean;
}

function isConnectedElement(maybeElement: object): boolean {
  return !('isConnected' in maybeElement) || Boolean((maybeElement as Element).isConnected);
}

/**
 * Stencil v4 + Rollup can hoist globalScript imports above the runtime's
 * `getRenderingRef`/`forceUpdate` assignments inside the shared runtime chunk,
 * causing `@stencil/store`'s top-level capture to read `undefined` and silently
 * disable component re-renders. Resolving those hooks lazily on `get`/`set`
 * guarantees live Stencil reactivity in dev, prod, and test environments.
 */
function attachLazyStencilSubscription<T extends { [key: string]: unknown } | object>(
  store: ObservableMap<T>,
): void {
  const runtime = StencilCore as unknown as StencilRuntimeHooks;
  const refsByElement = new WeakMap<object, WeakRef<object>>();
  const elmsToUpdate = new Map<string | number | symbol, Set<WeakRef<object>>>();

  const cleanup = (): void => {
    elmsToUpdate.forEach((refs, prop) => {
      const next = new Set<WeakRef<object>>();
      refs.forEach((ref) => {
        const elm = ref.deref();
        if (elm && isConnectedElement(elm)) {
          next.add(ref);
        }
      });
      elmsToUpdate.set(prop, next);
    });
  };

  let cleanupTimer: ReturnType<typeof setTimeout> | undefined;
  const scheduleCleanup = (): void => {
    if (cleanupTimer !== undefined) {
      clearTimeout(cleanupTimer);
    }
    cleanupTimer = setTimeout(() => {
      cleanupTimer = undefined;
      cleanup();
    }, 2000);
  };

  store.use({
    dispose: () => {
      if (cleanupTimer !== undefined) {
        clearTimeout(cleanupTimer);
        cleanupTimer = undefined;
      }
      elmsToUpdate.clear();
    },
    get: (propName) => {
      if (typeof runtime.getRenderingRef !== 'function') {
        return;
      }
      const elm = runtime.getRenderingRef();
      if (!elm) {
        return;
      }
      let ref = refsByElement.get(elm);
      if (!ref) {
        ref = new WeakRef(elm);
        refsByElement.set(elm, ref);
      }
      let refs = elmsToUpdate.get(propName);
      if (!refs) {
        refs = new Set();
        elmsToUpdate.set(propName, refs);
      }
      refs.add(ref);
    },
    set: (propName) => {
      if (typeof runtime.forceUpdate !== 'function') {
        return;
      }
      const refs = elmsToUpdate.get(propName);
      if (!refs) {
        return;
      }
      const next = new Set<WeakRef<object>>();
      refs.forEach((ref) => {
        const elm = ref.deref();
        if (elm && runtime.forceUpdate?.(elm)) {
          next.add(ref);
        }
      });
      elmsToUpdate.set(propName, next);
      scheduleCleanup();
    },
    reset: () => {
      if (typeof runtime.forceUpdate !== 'function') {
        return;
      }
      elmsToUpdate.forEach((refs) => {
        refs.forEach((ref) => {
          const elm = ref.deref();
          if (elm) {
            runtime.forceUpdate?.(elm);
          }
        });
      });
      scheduleCleanup();
    },
  });
}

export function createReactiveStore<T extends object>(
  defaultState: T,
  shouldUpdate?: (newV: unknown, oldValue: unknown, prop: keyof T) => boolean,
): ObservableMap<T> {
  const store = createObservableMap<T>(defaultState, shouldUpdate);
  attachLazyStencilSubscription(store);
  return store;
}

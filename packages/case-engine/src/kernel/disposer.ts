export interface DisposableCadObject {
  delete: () => void;
}

/**
 * Deterministic WASM heap manager for OpenCASCADE / replicad objects.
 * Tracks intermediate sketches, planes, tools, and shapes and disposes them in reverse order.
 */
export class CadDisposer {
  private readonly tracked = new Set<DisposableCadObject>();
  private disposed = false;

  /** Registers an object for disposal when `disposeAll()` runs and returns it for chaining. */
  track<T extends DisposableCadObject>(obj: T): T {
    this.tracked.add(obj);
    return obj;
  }

  /**
   * Promotes an object out of the intermediate disposal set (for example, a final output solid
   * returned to a caller or parent scope).
   */
  keep<T extends DisposableCadObject>(obj: T): T {
    this.tracked.delete(obj);
    return obj;
  }

  /** Number of currently tracked live objects. */
  get size(): number {
    return this.tracked.size;
  }

  /** Safely deletes all tracked objects in LIFO order, tolerating already-deleted handles. */
  disposeAll(): void {
    if (this.tracked.size === 0) {
      this.disposed = true;
      return;
    }
    const items = Array.from(this.tracked).reverse();
    this.tracked.clear();
    for (const item of items) {
      try {
        item.delete();
      } catch {
        // Ignore double-free / already-deleted Emscripten handles during cleanup.
      }
    }
    this.disposed = true;
  }

  /** Returns true if `disposeAll()` has already been called. */
  get isDisposed(): boolean {
    return this.disposed;
  }
}

/**
 * Runs a synchronous CAD construction callback inside an isolated disposal scope.
 * All tracked intermediates are released in `finally` unless explicitly promoted via `keep`.
 */
export function withCadScope<T>(fn: (disposer: CadDisposer) => T): T {
  const disposer = new CadDisposer();
  try {
    return fn(disposer);
  } finally {
    disposer.disposeAll();
  }
}

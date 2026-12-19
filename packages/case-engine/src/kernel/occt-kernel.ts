import { setOC } from 'replicad';

type OpenCascadeInstance = Parameters<typeof setOC>[0];

export interface CaseKernelInitOptions {
  /** URL for fetching replicad_single.wasm in browser / Web Worker environments. */
  wasmUrl?: string;
  /** URL for dynamically importing replicad_single.js in browser / Web Worker environments. */
  jsUrl?: string;
  /** Pre-loaded WASM binary bytes (useful in tests, offline desktop bundles, or custom loaders). */
  wasmBinary?: Uint8Array | ArrayBuffer;
}

type InitOpenCascadeFn = (options?: {
  wasmBinary?: Uint8Array | ArrayBuffer;
  locateFile?: (path: string, prefix?: string) => string;
}) => Promise<OpenCascadeInstance>;

const DEFAULT_BROWSER_WASM_URL = '/assets/wasm/replicad_single.wasm';
const DEFAULT_BROWSER_JS_URL = '/assets/wasm/replicad_single.js';

let kernelReady = false;
let initPromise: Promise<void> | null = null;

function isNodeRuntime(): boolean {
  return (
    typeof process !== 'undefined' &&
    typeof process.versions?.node === 'string' &&
    process.versions.node.length > 0
  );
}

async function importDynamicModule(specifier: string): Promise<Record<string, unknown>> {
  // Using a runtime variable prevents browser bundlers (Rollup/Stencil) from trying to bundle Node builtins.
  return (await import(specifier)) as Record<string, unknown>;
}

function resolveAbsoluteBrowserUrl(urlOrPath: string): string {
  if (/^(https?:|blob:|data:|file:)/i.test(urlOrPath)) {
    return urlOrPath;
  }
  const loc = (globalThis as { location?: { origin?: string; href?: string } }).location;
  let origin = loc?.origin && loc.origin !== 'null' ? loc.origin : '';
  if (!origin && loc?.href?.startsWith('blob:')) {
    try {
      const inner = new URL(loc.href.slice(5));
      if (inner.origin && inner.origin !== 'null') {
        origin = inner.origin;
      }
    } catch {
      // Ignore malformed blob href.
    }
  }
  if (urlOrPath.startsWith('/') && origin) {
    return `${origin}${urlOrPath}`;
  }
  if (loc?.href && !loc.href.startsWith('blob:')) {
    try {
      return new URL(urlOrPath, loc.href).href;
    } catch {
      return urlOrPath;
    }
  }
  return urlOrPath;
}

function resolveBrowserJsUrl(options: CaseKernelInitOptions): string {
  if (options.jsUrl) {
    return resolveAbsoluteBrowserUrl(options.jsUrl);
  }
  if (options.wasmUrl && /\.wasm(\?.*)?$/i.test(options.wasmUrl)) {
    return resolveAbsoluteBrowserUrl(options.wasmUrl.replace(/\.wasm(\?.*)?$/i, '.js$1'));
  }
  return resolveAbsoluteBrowserUrl(DEFAULT_BROWSER_JS_URL);
}

async function resolveNodeWasmBinary(): Promise<Uint8Array> {
  const fsModId = 'node:fs/promises';
  const modId = 'node:module';
  const pathModId = 'node:path';
  const [fsMod, moduleMod, pathMod] = await Promise.all([
    importDynamicModule(fsModId),
    importDynamicModule(modId),
    importDynamicModule(pathModId),
  ]);

  const readFile = fsMod.readFile as (path: string) => Promise<Uint8Array>;
  const createRequire = moduleMod.createRequire as (url: string) => {
    resolve: (id: string) => string;
  };
  const dirname = pathMod.dirname as (p: string) => string;
  const resolvePath = pathMod.resolve as (...segments: string[]) => string;

  const req = createRequire(import.meta.url);
  let wasmPath: string;
  try {
    wasmPath = req.resolve('replicad-opencascadejs/wasm');
  } catch {
    const pkgDir = dirname(req.resolve('replicad-opencascadejs/package.json'));
    wasmPath = resolvePath(pkgDir, 'dist', 'replicad_single.wasm');
  }

  const buf = await readFile(wasmPath);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
}

async function loadInitOpenCascade(options: CaseKernelInitOptions): Promise<InitOpenCascadeFn> {
  const useNodePackage = isNodeRuntime() && !options.jsUrl;
  const specifier = useNodePackage ? 'replicad-opencascadejs' : resolveBrowserJsUrl(options);
  const mod = (await importDynamicModule(specifier)) as unknown as {
    default?: InitOpenCascadeFn;
  };
  if (typeof mod.default === 'function') {
    return mod.default;
  }
  if (typeof mod === 'function') {
    return mod as unknown as InitOpenCascadeFn;
  }
  throw new Error(
    `Failed to resolve replicad-opencascadejs default initializer from "${specifier}".`,
  );
}

async function bootstrapKernel(options: CaseKernelInitOptions): Promise<void> {
  const initOC = await loadInitOpenCascade(options);

  let oc: OpenCascadeInstance;
  if (options.wasmBinary) {
    const binary =
      options.wasmBinary instanceof Uint8Array
        ? options.wasmBinary
        : new Uint8Array(options.wasmBinary);
    oc = await initOC({ wasmBinary: binary });
  } else if (isNodeRuntime() && (!options.wasmUrl || options.wasmUrl.startsWith('/'))) {
    const wasmBinary = await resolveNodeWasmBinary();
    oc = await initOC({ wasmBinary });
  } else {
    const targetUrl = resolveAbsoluteBrowserUrl(options.wasmUrl ?? DEFAULT_BROWSER_WASM_URL);
    if (typeof fetch === 'function') {
      const response = await fetch(targetUrl);
      if (!response.ok) {
        throw new Error(
          `Failed to fetch OpenCASCADE WASM from "${targetUrl}" (HTTP ${response.status}).`,
        );
      }
      const bytes = await response.arrayBuffer();
      oc = await initOC({
        wasmBinary: new Uint8Array(bytes),
        locateFile: () => targetUrl,
      });
    } else {
      oc = await initOC({
        locateFile: () => targetUrl,
      });
    }
  }

  setOC(oc);
  kernelReady = true;
}

/**
 * Lazily initializes the single-threaded OpenCASCADE WASM kernel for replicad.
 * Safe to call repeatedly or concurrently; concurrent calls share the same Promise.
 */
export async function initCaseKernel(options: CaseKernelInitOptions = {}): Promise<void> {
  if (kernelReady) {
    return;
  }
  if (!initPromise) {
    initPromise = bootstrapKernel(options).catch((error) => {
      initPromise = null;
      kernelReady = false;
      throw error;
    });
  }
  return initPromise;
}

/** Returns true once OpenCASCADE WASM has finished bootstrapping and `setOC` has run. */
export function isCaseKernelReady(): boolean {
  return kernelReady;
}

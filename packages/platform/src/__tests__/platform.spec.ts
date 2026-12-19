import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createTauriPlatformAdapter,
  createWebPlatformAdapter,
  getPlatformBridge,
  isTauri,
  resetPlatformBridge,
  type SecretStore,
  type TauriAdapterDeps,
} from '../index.js';

describe('@keyforge/platform', () => {
  const originalTauriInternals = (window as Window & { __TAURI_INTERNALS__?: unknown })
    .__TAURI_INTERNALS__;

  beforeEach(() => {
    resetPlatformBridge();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalTauriInternals === undefined) {
      delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
    } else {
      (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ =
        originalTauriInternals;
    }
    resetPlatformBridge();
  });

  describe('isTauri()', () => {
    it('returns false in standard web environment', () => {
      delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
      expect(isTauri()).toBe(false);
    });

    it('returns true when __TAURI_INTERNALS__ is defined on window', () => {
      (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
      expect(isTauri()).toBe(true);
    });

    it('returns false when __TAURI_INTERNALS__ is explicitly undefined', () => {
      (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = undefined;
      expect(isTauri()).toBe(false);
    });

    it('returns false when window is undefined (SSR/node)', () => {
      vi.stubGlobal('window', undefined);
      expect(isTauri()).toBe(false);
      vi.unstubAllGlobals();
    });
  });

  describe('createWebPlatformAdapter()', () => {
    it('reports runtime as web and returns null local tools', async () => {
      const adapter = createWebPlatformAdapter();
      expect(adapter.runtime).toBe('web');
      await expect(adapter.detectLocalTools()).resolves.toEqual({
        kicadCli: null,
        freerouting: null,
        fastroute: null,
      });
      await expect(adapter.runLocalKicadErc?.('a.kicad_sch', 'erc.json')).resolves.toMatchObject({
        ok: false,
        tool: 'kicad-cli',
        exitCode: null,
      });
      await expect(adapter.runLocalKicadDrc?.('a.kicad_pcb', 'drc.json')).resolves.toMatchObject({
        ok: false,
        tool: 'kicad-cli',
        exitCode: null,
      });
      await expect(adapter.runLocalKicadGerbers?.('a.kicad_pcb', 'out')).resolves.toMatchObject({
        ok: false,
        tool: 'kicad-cli',
        exitCode: null,
      });
      await expect(
        adapter.runLocalAutorouter?.('fastroute', 'a.dsn', 'a.ses'),
      ).resolves.toMatchObject({
        ok: false,
        tool: 'fastroute',
        exitCode: null,
      });
    });

    it('saves string and binary files via Blob anchor download', async () => {
      const adapter = createWebPlatformAdapter();
      const createObjectURL = vi.fn(() => 'blob:keyforge-test');
      const revokeObjectURL = vi.fn();
      vi.stubGlobal('URL', {
        ...URL,
        createObjectURL,
        revokeObjectURL,
      });
      const clickSpy = vi
        .spyOn(HTMLAnchorElement.prototype, 'click')
        .mockImplementation(() => undefined);

      const textResult = await adapter.saveFile({
        filename: 'layout.json',
        content: '{"keys":[]}',
        mimeType: 'application/json',
      });

      expect(textResult).toEqual({ saved: true, path: 'layout.json' });
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:keyforge-test');

      const binaryResult = await adapter.saveFile({
        filename: 'plate.stl',
        content: new Uint8Array([1, 2, 3, 4]),
      });

      expect(binaryResult).toEqual({ saved: true, path: 'plate.stl' });
      expect(createObjectURL).toHaveBeenCalledTimes(2);
      vi.unstubAllGlobals();
    });

    it('returns { saved: false } when URL.createObjectURL is unavailable', async () => {
      const adapter = createWebPlatformAdapter();
      vi.stubGlobal('URL', {});
      const result = await adapter.saveFile({
        filename: 'test.txt',
        content: 'hello',
      });
      expect(result).toEqual({ saved: false });
      vi.unstubAllGlobals();
    });

    it('picks a text file via hidden file input and reads its text', async () => {
      const adapter = createWebPlatformAdapter();
      const mockFile = {
        name: 'corne.kle.json',
        text: vi.fn().mockResolvedValue('[{"name":"Corne"}]'),
      } as unknown as File;

      const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (
        this: HTMLInputElement,
      ) {
        Object.defineProperty(this, 'files', {
          configurable: true,
          value: [mockFile],
        });
        this.dispatchEvent(new Event('change'));
      });

      const picked = await adapter.pickTextFile({ accept: '.json,.kle' });
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(picked).toEqual({
        name: 'corne.kle.json',
        content: '[{"name":"Corne"}]',
      });
    });

    it('returns null when file picker is cancelled', async () => {
      const adapter = createWebPlatformAdapter();
      vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(function (
        this: HTMLInputElement,
      ) {
        this.dispatchEvent(new Event('cancel'));
      });

      const picked = await adapter.pickTextFile();
      expect(picked).toBeNull();
    });

    it('stores, reads, and removes secrets in namespaced storage', async () => {
      const adapter = createWebPlatformAdapter();
      expect(await adapter.secretStore.get('octopart_key')).toBeNull();

      await adapter.secretStore.set('octopart_key', 'secret-123');
      expect(await adapter.secretStore.get('octopart_key')).toBe('secret-123');
      expect(localStorage.getItem('keyforge:secret:octopart_key')).toBe('secret-123');

      await adapter.secretStore.remove('octopart_key');
      expect(await adapter.secretStore.get('octopart_key')).toBeNull();
    });

    it('falls back to in-memory storage if localStorage throws', async () => {
      const adapter = createWebPlatformAdapter();
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('QuotaExceededError');
      });
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('SecurityError');
      });
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
        throw new Error('SecurityError');
      });

      await adapter.secretStore.set('api_key', 'fallback-secret');
      expect(await adapter.secretStore.get('api_key')).toBe('fallback-secret');
      await adapter.secretStore.remove('api_key');
      expect(await adapter.secretStore.get('api_key')).toBeNull();
    });

    it('delegates httpFetch to global fetch', async () => {
      const adapter = createWebPlatformAdapter();
      const mockResponse = new Response('ok', { status: 200 });
      const fetchSpy = vi.fn().mockResolvedValue(mockResponse);
      vi.stubGlobal('fetch', fetchSpy);

      const response = await adapter.httpFetch('https://example.com/bom', { method: 'GET' });
      expect(response).toBe(mockResponse);
      expect(fetchSpy).toHaveBeenCalledWith('https://example.com/bom', { method: 'GET' });
      vi.unstubAllGlobals();
    });
  });

  describe('createTauriPlatformAdapter()', () => {
    function createMockDeps(): Required<TauriAdapterDeps> {
      const secretMap = new Map<string, string>();
      const secretStore: SecretStore = {
        async get(key) {
          return secretMap.get(key) ?? null;
        },
        async set(key, value) {
          secretMap.set(key, value);
        },
        async remove(key) {
          secretMap.delete(key);
        },
      };

      return {
        invoke: vi.fn(),
        saveDialog: vi.fn(),
        openDialog: vi.fn(),
        writeTextFile: vi.fn(),
        writeFile: vi.fn(),
        readTextFile: vi.fn(),
        tauriFetch: vi.fn(),
        secretStore,
      };
    }

    it('reports runtime as tauri', () => {
      const adapter = createTauriPlatformAdapter(createMockDeps());
      expect(adapter.runtime).toBe('tauri');
    });

    it('saves text and binary files using Tauri dialog and fs deps', async () => {
      const deps = createMockDeps();
      deps.saveDialog
        .mockResolvedValueOnce('/tmp/design.json')
        .mockResolvedValueOnce('/tmp/case.stl');
      const adapter = createTauriPlatformAdapter(deps);

      const textRes = await adapter.saveFile({
        filename: 'design.json',
        content: '{"version":1}',
      });
      expect(textRes).toEqual({ saved: true, path: '/tmp/design.json' });
      expect(deps.writeTextFile).toHaveBeenCalledWith('/tmp/design.json', '{"version":1}');
      expect(deps.writeFile).not.toHaveBeenCalled();

      const bytes = new Uint8Array([9, 8, 7]);
      const binRes = await adapter.saveFile({
        filename: 'case.stl',
        content: bytes,
      });
      expect(binRes).toEqual({ saved: true, path: '/tmp/case.stl' });
      expect(deps.writeFile).toHaveBeenCalledWith('/tmp/case.stl', bytes);
    });

    it('returns { saved: false } when saveDialog is cancelled', async () => {
      const deps = createMockDeps();
      deps.saveDialog.mockResolvedValue(null);
      const adapter = createTauriPlatformAdapter(deps);

      const res = await adapter.saveFile({ filename: 'design.json', content: '{}' });
      expect(res).toEqual({ saved: false });
      expect(deps.writeTextFile).not.toHaveBeenCalled();
    });

    it('picks a text file with parsed filters and extracts filename', async () => {
      const deps = createMockDeps();
      deps.openDialog.mockResolvedValue('/home/user/keyboards/sofle.json');
      deps.readTextFile.mockResolvedValue('{"rows":4}');
      const adapter = createTauriPlatformAdapter(deps);

      const picked = await adapter.pickTextFile({
        accept: '.json, .kle',
        title: 'Import Layout',
      });

      expect(deps.openDialog).toHaveBeenCalledWith({
        multiple: false,
        directory: false,
        title: 'Import Layout',
        filters: [{ name: 'Supported Files', extensions: ['json', 'kle'] }],
      });
      expect(picked).toEqual({ name: 'sofle.json', content: '{"rows":4}' });
    });

    it('returns null when openDialog is cancelled', async () => {
      const deps = createMockDeps();
      deps.openDialog.mockResolvedValue(null);
      const adapter = createTauriPlatformAdapter(deps);

      expect(await adapter.pickTextFile()).toBeNull();
      expect(deps.readTextFile).not.toHaveBeenCalled();
    });

    it('delegates httpFetch and detectLocalTools via Tauri deps', async () => {
      const deps = createMockDeps();
      const mockResponse = new Response('{"price":0.42}', { status: 200 });
      deps.tauriFetch.mockResolvedValue(mockResponse);
      deps.invoke.mockResolvedValue({
        kicadCli: '/usr/bin/kicad-cli',
        freerouting: null,
      });

      const adapter = createTauriPlatformAdapter(deps);

      expect(await adapter.httpFetch('https://api.example.com/parts')).toBe(mockResponse);
      expect(await adapter.detectLocalTools()).toEqual({
        kicadCli: '/usr/bin/kicad-cli',
        freerouting: null,
        fastroute: null,
      });
      expect(deps.invoke).toHaveBeenCalledWith('detect_local_tools');

      const mockExec = {
        ok: true,
        tool: 'kicad-cli',
        exitCode: 0,
        stdout: 'ok',
        stderr: '',
        outputPath: '/tmp/out',
      };
      deps.invoke.mockResolvedValue(mockExec);

      await expect(
        adapter.runLocalKicadErc?.('/tmp/a.kicad_sch', '/tmp/erc.json'),
      ).resolves.toEqual(mockExec);
      expect(deps.invoke).toHaveBeenCalledWith('run_local_kicad_erc', {
        schematicPath: '/tmp/a.kicad_sch',
        outputJsonPath: '/tmp/erc.json',
      });

      await expect(
        adapter.runLocalKicadDrc?.('/tmp/a.kicad_pcb', '/tmp/drc.json'),
      ).resolves.toEqual(mockExec);
      expect(deps.invoke).toHaveBeenCalledWith('run_local_kicad_drc', {
        pcbPath: '/tmp/a.kicad_pcb',
        outputJsonPath: '/tmp/drc.json',
      });

      await expect(
        adapter.runLocalKicadGerbers?.('/tmp/a.kicad_pcb', '/tmp/gerbers'),
      ).resolves.toEqual(mockExec);
      expect(deps.invoke).toHaveBeenCalledWith('run_local_kicad_gerbers', {
        pcbPath: '/tmp/a.kicad_pcb',
        outputDir: '/tmp/gerbers',
      });

      await expect(
        adapter.runLocalAutorouter?.('freerouting', '/tmp/a.dsn', '/tmp/a.ses'),
      ).resolves.toEqual(mockExec);
      expect(deps.invoke).toHaveBeenCalledWith('run_local_autorouter', {
        engine: 'freerouting',
        dsnPath: '/tmp/a.dsn',
        sesPath: '/tmp/a.ses',
      });
    });

    it('invokes pricing_http_request and converts response to Fetch Response', async () => {
      const deps = createMockDeps();
      deps.invoke.mockResolvedValue({
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: '{"ok":true}',
      });
      const adapter = createTauriPlatformAdapter(deps);

      const res = await adapter.pricingHttpFetch?.('https://wmsc.lcsc.com/ftps/wm/product/detail', {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });

      expect(res).toBeDefined();
      expect(res?.status).toBe(200);
      await expect(res?.json()).resolves.toEqual({ ok: true });
      expect(deps.invoke).toHaveBeenCalledWith('pricing_http_request', {
        request: {
          url: 'https://wmsc.lcsc.com/ftps/wm/product/detail',
          method: 'GET',
          headers: { Accept: 'application/json' },
        },
      });
    });

    it('uses OS keyring commands by default and falls back cleanly when keyring throws', async () => {
      const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
        if (cmd === 'keyring_get_secret' && args?.key === 'pricing:mouser_api_key') {
          return 'os-key-value';
        }
        if (cmd === 'keyring_set_secret' || cmd === 'keyring_delete_secret') {
          return undefined;
        }
        return null;
      });
      const adapter = createTauriPlatformAdapter({ invoke });

      await adapter.secretStore.set('pricing:mouser_api_key', 'os-key-value');
      expect(invoke).toHaveBeenCalledWith('keyring_set_secret', {
        key: 'pricing:mouser_api_key',
        value: 'os-key-value',
      });
      await expect(adapter.secretStore.get('pricing:mouser_api_key')).resolves.toBe('os-key-value');
      await adapter.secretStore.remove('pricing:mouser_api_key');
      expect(invoke).toHaveBeenCalledWith('keyring_delete_secret', {
        key: 'pricing:mouser_api_key',
      });

      // Fallback when headless OS keyring throws.
      const failingInvoke = vi.fn().mockRejectedValue(new Error('Keyring daemon unavailable'));
      const fallbackAdapter = createTauriPlatformAdapter({ invoke: failingInvoke });
      await fallbackAdapter.secretStore.set('pricing:tme_token', 'fallback-tok');
      await expect(fallbackAdapter.secretStore.get('pricing:tme_token')).resolves.toBe(
        'fallback-tok',
      );
      await fallbackAdapter.secretStore.remove('pricing:tme_token');
      await expect(fallbackAdapter.secretStore.get('pricing:tme_token')).resolves.toBeNull();
    });
  });

  describe('getPlatformBridge()', () => {
    it('returns a cached singleton matching the detected runtime', () => {
      delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
      const web1 = getPlatformBridge();
      const web2 = getPlatformBridge();
      expect(web1).toBe(web2);
      expect(web1.runtime).toBe('web');

      (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
      const tauri1 = getPlatformBridge();
      expect(tauri1.runtime).toBe('tauri');
      expect(tauri1).not.toBe(web1);
    });
  });
});

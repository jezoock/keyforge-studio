import { createNamespacedSecretStore } from './secret-store.js';
import type {
  LocalAutorouterEngine,
  LocalToolExecResult,
  LocalToolsStatus,
  PickedTextFile,
  PickTextFileOptions,
  PlatformBridge,
  SaveFileOptions,
  SaveFileResult,
} from './types.js';

const DESKTOP_REQUIRED_MSG = 'Local CLI tools require KeyForge Studio Desktop (Tauri).';

function desktopRequiredResult(tool: string): LocalToolExecResult {
  return {
    ok: false,
    tool,
    exitCode: null,
    stdout: '',
    stderr: DESKTOP_REQUIRED_MSG,
    outputPath: null,
  };
}

function toBlobPart(content: string | Uint8Array): BlobPart {
  if (typeof content === 'string') {
    return content;
  }
  const copy = new Uint8Array(content.byteLength);
  copy.set(content);
  return copy.buffer;
}

export function createWebPlatformAdapter(): PlatformBridge {
  const secretStore = createNamespacedSecretStore();

  return {
    runtime: 'web',
    secretStore,

    async saveFile(options: SaveFileOptions): Promise<SaveFileResult> {
      if (
        typeof document === 'undefined' ||
        typeof URL === 'undefined' ||
        typeof URL.createObjectURL !== 'function'
      ) {
        return { saved: false };
      }

      const mimeType =
        options.mimeType ??
        (typeof options.content === 'string'
          ? 'text/plain;charset=utf-8'
          : 'application/octet-stream');
      const blob = new Blob([toBlobPart(options.content)], { type: mimeType });
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a');

      try {
        anchor.href = objectUrl;
        anchor.download = options.filename;
        anchor.style.display = 'none';
        document.body.appendChild(anchor);
        anchor.click();
        return { saved: true, path: options.filename };
      } finally {
        anchor.remove();
        if (typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(objectUrl);
        }
      }
    },

    async pickTextFile(options?: PickTextFileOptions): Promise<PickedTextFile | null> {
      if (typeof document === 'undefined') {
        return null;
      }

      return new Promise<PickedTextFile | null>((resolve, reject) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.style.display = 'none';
        if (options?.accept) {
          input.accept = options.accept;
        }

        let settled = false;
        const cleanup = () => {
          input.removeEventListener('change', onChange);
          input.removeEventListener('cancel', onCancel);
          input.remove();
        };

        const finish = (value: PickedTextFile | null) => {
          if (settled) {
            return;
          }
          settled = true;
          cleanup();
          resolve(value);
        };

        const onCancel = () => {
          finish(null);
        };

        const onChange = async () => {
          const file = input.files?.[0];
          if (!file) {
            finish(null);
            return;
          }
          try {
            const content = await file.text();
            finish({ name: file.name, content });
          } catch (error) {
            if (!settled) {
              settled = true;
              cleanup();
              reject(error);
            }
          }
        };

        input.addEventListener('change', onChange);
        input.addEventListener('cancel', onCancel);
        document.body.appendChild(input);
        input.click();
      });
    },

    async httpFetch(url: string, init?: RequestInit): Promise<Response> {
      if (typeof globalThis.fetch !== 'function') {
        throw new Error('Fetch API is not available in the current runtime.');
      }
      return globalThis.fetch(url, init);
    },

    async detectLocalTools(): Promise<LocalToolsStatus> {
      return {
        kicadCli: null,
        freerouting: null,
        fastroute: null,
      };
    },

    async runLocalKicadErc(): Promise<LocalToolExecResult> {
      return desktopRequiredResult('kicad-cli');
    },

    async runLocalKicadDrc(): Promise<LocalToolExecResult> {
      return desktopRequiredResult('kicad-cli');
    },

    async runLocalKicadGerbers(): Promise<LocalToolExecResult> {
      return desktopRequiredResult('kicad-cli');
    },

    async runLocalAutorouter(engine: LocalAutorouterEngine): Promise<LocalToolExecResult> {
      return desktopRequiredResult(engine);
    },
  };
}

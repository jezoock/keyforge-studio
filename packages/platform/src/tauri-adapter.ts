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
  SecretStore,
} from './types.js';

export interface TauriDialogFilter {
  name: string;
  extensions: string[];
}

export interface TauriAdapterDeps {
  invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  saveDialog?: (options?: { defaultPath?: string; title?: string }) => Promise<string | null>;
  openDialog?: (options?: {
    multiple?: boolean;
    directory?: boolean;
    title?: string;
    filters?: TauriDialogFilter[];
  }) => Promise<string | string[] | null>;
  writeTextFile?: (path: string, contents: string) => Promise<void>;
  writeFile?: (path: string, contents: Uint8Array) => Promise<void>;
  readTextFile?: (path: string) => Promise<string>;
  tauriFetch?: (url: string, init?: RequestInit) => Promise<Response>;
  secretStore?: SecretStore;
}

function parseAcceptToFilters(accept?: string): TauriDialogFilter[] | undefined {
  if (!accept) {
    return undefined;
  }

  const extensions = accept
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.startsWith('.'))
    .map((part) => part.slice(1).toLowerCase())
    .filter((ext) => ext.length > 0);

  if (extensions.length === 0) {
    return undefined;
  }

  return [{ name: 'Supported Files', extensions }];
}

function extractFilename(filePath: string): string {
  const parts = filePath.split(/[/\\]/);
  return parts[parts.length - 1] || filePath;
}

export function createTauriPlatformAdapter(deps: TauriAdapterDeps = {}): PlatformBridge {
  const secretStore = deps.secretStore ?? createNamespacedSecretStore();

  const getInvoke = async () => {
    if (deps.invoke) {
      return deps.invoke;
    }
    const core = await import('@tauri-apps/api/core');
    return core.invoke;
  };

  const getDialog = async () => {
    if (deps.saveDialog && deps.openDialog) {
      return { save: deps.saveDialog, open: deps.openDialog };
    }
    const dialog = await import('@tauri-apps/plugin-dialog');
    return {
      save: deps.saveDialog ?? dialog.save,
      open: deps.openDialog ?? dialog.open,
    };
  };

  const getFs = async () => {
    if (deps.writeTextFile && deps.writeFile && deps.readTextFile) {
      return {
        writeTextFile: deps.writeTextFile,
        writeFile: deps.writeFile,
        readTextFile: deps.readTextFile,
      };
    }
    const fs = await import('@tauri-apps/plugin-fs');
    return {
      writeTextFile: deps.writeTextFile ?? fs.writeTextFile,
      writeFile: deps.writeFile ?? fs.writeFile,
      readTextFile: deps.readTextFile ?? fs.readTextFile,
    };
  };

  const getFetch = async () => {
    if (deps.tauriFetch) {
      return deps.tauriFetch;
    }
    const http = await import('@tauri-apps/plugin-http');
    return http.fetch as (url: string, init?: RequestInit) => Promise<Response>;
  };

  return {
    runtime: 'tauri',
    secretStore,

    async saveFile(options: SaveFileOptions): Promise<SaveFileResult> {
      const { save } = await getDialog();
      const targetPath = await save({ defaultPath: options.filename });
      if (!targetPath) {
        return { saved: false };
      }

      const { writeTextFile, writeFile } = await getFs();
      if (typeof options.content === 'string') {
        await writeTextFile(targetPath, options.content);
      } else {
        await writeFile(targetPath, options.content);
      }

      return { saved: true, path: targetPath };
    },

    async pickTextFile(options?: PickTextFileOptions): Promise<PickedTextFile | null> {
      const { open } = await getDialog();
      const filters = parseAcceptToFilters(options?.accept);
      const selected = await open({
        multiple: false,
        directory: false,
        title: options?.title,
        filters,
      });

      const filePath = Array.isArray(selected) ? selected[0] : selected;
      if (!filePath) {
        return null;
      }

      const { readTextFile } = await getFs();
      const content = await readTextFile(filePath);
      return {
        name: extractFilename(filePath),
        content,
      };
    },

    async httpFetch(url: string, init?: RequestInit): Promise<Response> {
      const tauriFetch = await getFetch();
      return tauriFetch(url, init);
    },

    async detectLocalTools(): Promise<LocalToolsStatus> {
      const invoke = await getInvoke();
      const result = await invoke<Partial<LocalToolsStatus>>('detect_local_tools');
      return {
        kicadCli: result.kicadCli ?? null,
        freerouting: result.freerouting ?? null,
        fastroute: result.fastroute ?? null,
      };
    },

    async runLocalKicadErc(
      schematicPath: string,
      outputJsonPath: string,
    ): Promise<LocalToolExecResult> {
      const invoke = await getInvoke();
      return invoke<LocalToolExecResult>('run_local_kicad_erc', {
        schematicPath,
        outputJsonPath,
      });
    },

    async runLocalKicadDrc(pcbPath: string, outputJsonPath: string): Promise<LocalToolExecResult> {
      const invoke = await getInvoke();
      return invoke<LocalToolExecResult>('run_local_kicad_drc', {
        pcbPath,
        outputJsonPath,
      });
    },

    async runLocalKicadGerbers(pcbPath: string, outputDir: string): Promise<LocalToolExecResult> {
      const invoke = await getInvoke();
      return invoke<LocalToolExecResult>('run_local_kicad_gerbers', {
        pcbPath,
        outputDir,
      });
    },

    async runLocalAutorouter(
      engine: LocalAutorouterEngine,
      dsnPath: string,
      sesPath: string,
    ): Promise<LocalToolExecResult> {
      const invoke = await getInvoke();
      return invoke<LocalToolExecResult>('run_local_autorouter', {
        engine,
        dsnPath,
        sesPath,
      });
    },
  };
}

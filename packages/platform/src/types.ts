export type PlatformRuntime = 'web' | 'tauri';

export interface LocalToolsStatus {
  kicadCli: string | null;
  freerouting: string | null;
  fastroute: string | null;
}

export interface SaveFileOptions {
  filename: string;
  content: string | Uint8Array;
  mimeType?: string;
}

export interface SaveFileResult {
  saved: boolean;
  path?: string;
}

export interface PickTextFileOptions {
  accept?: string;
  title?: string;
}

export interface PickedTextFile {
  name: string;
  content: string;
}

export interface SecretStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export type LocalAutorouterEngine = 'fastroute' | 'freerouting';

export interface LocalToolExecResult {
  ok: boolean;
  tool: string;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  outputPath?: string | null;
}

export interface PlatformBridge {
  readonly runtime: PlatformRuntime;
  saveFile(options: SaveFileOptions): Promise<SaveFileResult>;
  pickTextFile(options?: PickTextFileOptions): Promise<PickedTextFile | null>;
  readonly secretStore: SecretStore;
  httpFetch(url: string, init?: RequestInit): Promise<Response>;
  pricingHttpFetch?(url: string, init?: RequestInit): Promise<Response>;
  detectLocalTools(): Promise<LocalToolsStatus>;
  runLocalKicadErc?(schematicPath: string, outputJsonPath: string): Promise<LocalToolExecResult>;
  runLocalKicadDrc?(pcbPath: string, outputJsonPath: string): Promise<LocalToolExecResult>;
  runLocalKicadGerbers?(pcbPath: string, outputDir: string): Promise<LocalToolExecResult>;
  runLocalAutorouter?(
    engine: LocalAutorouterEngine,
    dsnPath: string,
    sesPath: string,
  ): Promise<LocalToolExecResult>;
}

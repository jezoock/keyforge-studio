import {
  type PcbDesign,
  type RoutingOptions,
  type RoutingProgress,
  type RoutingResult,
  routePcbDesign,
} from '@keyforge/pcb-engine';

export interface PcbRouterWorkerRequest {
  type: 'route';
  design: PcbDesign;
  options?: Omit<RoutingOptions, 'onProgress'>;
}

export type PcbRouterWorkerResponse =
  | { type: 'progress'; progress: RoutingProgress }
  | { type: 'done'; result: RoutingResult }
  | { type: 'error'; message: string };

interface WorkerScopeLike {
  postMessage: (message: PcbRouterWorkerResponse) => void;
  addEventListener: (
    type: 'message',
    listener: (event: MessageEvent<PcbRouterWorkerRequest>) => void,
  ) => void;
}

/**
 * Handles an incoming autorouter worker request and posts progress/done/error events back.
 */
export function handlePcbRouterWorkerMessage(
  request: PcbRouterWorkerRequest,
  postMessage: (message: PcbRouterWorkerResponse) => void,
): void {
  if (request.type !== 'route') {
    postMessage({ type: 'error', message: 'Unsupported PCB router worker message type.' });
    return;
  }

  try {
    const result = routePcbDesign(request.design, {
      ...request.options,
      onProgress: (progress) => {
        postMessage({ type: 'progress', progress });
      },
    });
    postMessage({ type: 'done', result });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    postMessage({ type: 'error', message });
  }
}

const workerScope = globalThis as unknown as Partial<WorkerScopeLike>;
if (
  typeof workerScope.addEventListener === 'function' &&
  typeof workerScope.postMessage === 'function' &&
  typeof (globalThis as { document?: unknown }).document === 'undefined'
) {
  const post = workerScope.postMessage.bind(workerScope);
  workerScope.addEventListener('message', (event) => {
    handlePcbRouterWorkerMessage(event.data, post);
  });
}

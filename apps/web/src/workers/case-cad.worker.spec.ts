// @vitest-environment node
import { createProjectFromPreset } from '@keyforge/core-model';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  type CaseCadWorkerResponse,
  exportCaseBundleWorker,
  generateCaseModelWorker,
  handleCaseCadWorkerMessage,
} from './case-cad.worker.js';

describe('case-cad.worker', () => {
  it('generates case model and exports STL/3MF/STEP bundles via worker entrypoints', async () => {
    const project = createProjectFromPreset('macropad-3x3-encoder');
    project.case.mountStyle = 'tray';

    const model = await generateCaseModelWorker(project, { include3mf: false });
    expect(model.mountStyle).toBe('tray');
    expect(model.parts.length).toBe(1);

    const stlBundle = await exportCaseBundleWorker(project, 'stl');
    expect(stlBundle.mimeType).toBe('application/zip');
    expect(stlBundle.filename).toBe(`${project.slug}-case-stl.zip`);
    expect(stlBundle.partFiles?.length).toBe(1);
    const unzipped = unzipSync(stlBundle.bytes);
    expect(Object.keys(unzipped).length).toBe(1);

    const threemfBundle = await exportCaseBundleWorker(project, '3mf');
    expect(threemfBundle.mimeType).toBe('model/3mf');
    expect(threemfBundle.filename).toBe(`${project.slug}-case.3mf`);

    const stepBundle = await exportCaseBundleWorker(project, 'step');
    expect(stepBundle.mimeType).toBe('application/step');
    expect(strFromU8(stepBundle.bytes)).toContain('ISO-10303-21;');
  }, 60_000);

  it('handles worker message envelopes cleanly and reports errors', async () => {
    const project = createProjectFromPreset('macropad-3x3-encoder');
    const messages: CaseCadWorkerResponse[] = [];

    await handleCaseCadWorkerMessage({ type: 'generate', project }, (msg) => {
      messages.push(msg);
    });
    expect(messages[0]?.type).toBe('done');

    const errorMessages: CaseCadWorkerResponse[] = [];
    await handleCaseCadWorkerMessage(
      { type: 'invalid' } as unknown as Parameters<typeof handleCaseCadWorkerMessage>[0],
      (msg) => {
        errorMessages.push(msg);
      },
    );
    expect(errorMessages[0]?.type).toBe('error');
  }, 60_000);
});

import { Component, Host, h, State } from '@stencil/core';
import {
  exportKleRaw,
  importKleRaw,
  projectState,
  setRawPanelOpen,
} from '../../global/project-store';

type KleFormatMode = 'raw' | 'json';

@Component({
  tag: 'kf-kle-raw-panel',
  styleUrl: 'kf-kle-raw-panel.scss',
  shadow: false,
})
export class KfKleRawPanel {
  @State() private formatMode: KleFormatMode = 'raw';
  @State() private draftText = '';
  @State() private isDirty = false;
  @State() private errorMessage: string | null = null;
  @State() private statusMessage: string | null = null;

  private lastSyncedSignature = '';
  private statusTimer?: ReturnType<typeof setTimeout>;

  componentWillLoad(): void {
    this.syncFromLayout();
  }

  disconnectedCallback(): void {
    if (this.statusTimer) {
      clearTimeout(this.statusTimer);
    }
  }

  private showTemporaryStatus(msg: string): void {
    this.statusMessage = msg;
    if (this.statusTimer) {
      clearTimeout(this.statusTimer);
    }
    this.statusTimer = setTimeout(() => {
      this.statusMessage = null;
    }, 2200);
  }

  private serializeCurrent(mode: KleFormatMode = this.formatMode): string {
    return exportKleRaw({
      rawDataFormat: mode === 'raw',
      includeMetadata: true,
      pretty: true,
    });
  }

  private syncFromLayout = (): void => {
    const serialized = this.serializeCurrent(this.formatMode);
    this.draftText = serialized;
    this.lastSyncedSignature = `${this.formatMode}:${serialized}`;
    this.isDirty = false;
    this.errorMessage = null;
  };

  private handleFormatChange = (mode: KleFormatMode): void => {
    if (mode === this.formatMode) {
      return;
    }
    this.formatMode = mode;
    if (!this.isDirty) {
      this.syncFromLayout();
    } else {
      this.errorMessage = null;
    }
  };

  private handleTextInput = (event: Event): void => {
    const target = event.target as HTMLTextAreaElement;
    this.draftText = target.value;
    this.isDirty = true;
    if (this.errorMessage) {
      this.errorMessage = null;
    }
  };

  private handleApply = (): void => {
    const result = importKleRaw(this.draftText);
    if (!result.ok) {
      this.errorMessage = result.error;
      return;
    }
    this.errorMessage = null;
    this.syncFromLayout();
    this.showTemporaryStatus('Applied to layout');
  };

  private handleCopy = async (): Promise<void> => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(this.draftText);
      } else {
        const temp = document.createElement('textarea');
        temp.value = this.draftText;
        temp.style.position = 'fixed';
        temp.style.opacity = '0';
        document.body.appendChild(temp);
        temp.select();
        document.execCommand('copy');
        document.body.removeChild(temp);
      }
      this.showTemporaryStatus('Copied to clipboard');
    } catch {
      this.errorMessage = 'Could not copy to clipboard in this environment.';
    }
  };

  render() {
    // Keep textarea live-synced with layout mutations when user is not mid-edit.
    const liveSerialized = this.serializeCurrent(this.formatMode);
    const liveSignature = `${this.formatMode}:${projectState.project.updatedAt}:${liveSerialized}`;
    if (!this.isDirty && liveSignature !== this.lastSyncedSignature) {
      this.draftText = liveSerialized;
      this.lastSyncedSignature = liveSignature;
    }

    return (
      <Host class="kf-kle-raw-panel">
        <div class="kf-raw__header">
          <div class="kf-raw__header-left">
            <span class="kf-raw__title">KLE Raw Data</span>
            <fieldset class="kf-raw__format-toggle" aria-label="KLE output format">
              <button
                type="button"
                class={{
                  'kf-raw__tab': true,
                  '--active': this.formatMode === 'raw',
                }}
                aria-pressed={this.formatMode === 'raw' ? 'true' : 'false'}
                onClick={() => this.handleFormatChange('raw')}
              >
                Raw Data
              </button>
              <button
                type="button"
                class={{
                  'kf-raw__tab': true,
                  '--active': this.formatMode === 'json',
                }}
                aria-pressed={this.formatMode === 'json' ? 'true' : 'false'}
                onClick={() => this.handleFormatChange('json')}
              >
                JSON Array
              </button>
            </fieldset>
            {this.isDirty && <ds-badge type="warning">Unsaved edits</ds-badge>}
            {this.statusMessage && <ds-badge type="success">{this.statusMessage}</ds-badge>}
          </div>

          <div class="kf-raw__actions">
            <ds-trigger type="button" mods="xs,stl-1" onClick={this.handleApply}>
              Apply to Layout
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              onClick={() => {
                this.syncFromLayout();
                this.showTemporaryStatus('Synced from layout');
              }}
            >
              <ds-icon type="refresh" />
              <span>Sync from Layout</span>
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              onClick={() => {
                void this.handleCopy();
              }}
            >
              Copy to Clipboard
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="xs,stl-2"
              label="Close raw KLE panel"
              onClick={() => setRawPanelOpen(false)}
            >
              <ds-icon type="cancel" />
            </ds-trigger>
          </div>
        </div>

        {this.errorMessage && (
          <div class="kf-raw__error">
            <ds-alert
              type="error"
              heading="Invalid KLE syntax"
              live="assertive"
              mods="kf-raw-alert"
            >
              <p>{this.errorMessage}</p>
            </ds-alert>
          </div>
        )}

        <textarea
          class="kf-textarea kf-raw__textarea"
          spellcheck="false"
          aria-label="KLE layout raw data editor"
          value={this.draftText}
          onInput={this.handleTextInput}
        />
      </Host>
    );
  }
}

import { Component, Host, h, Prop } from '@stencil/core';
import { getWorkshopDefinition, state, type WorkshopId } from '../../global/app-store';

@Component({
  tag: 'kf-workshop-placeholder',
  styleUrl: 'kf-workshop-placeholder.scss',
  shadow: false,
})
export class KfWorkshopPlaceholder {
  @Prop() workshopId: WorkshopId = 'projects';

  private renderToolStatus(label: string, path: string | null) {
    const detected = path !== null;
    return (
      <li class="kf-tool-row">
        <span class="kf-tool-row__name">{label}</span>
        <div class="kf-tool-row__status">
          <ds-badge type={detected ? 'success' : 'neutral'}>
            {detected ? 'Detected' : 'Not Detected'}
          </ds-badge>
          {path && <code class="kf-tool-row__path">{path}</code>}
        </div>
      </li>
    );
  }

  render() {
    const workshop = getWorkshopDefinition(this.workshopId);

    return (
      <Host class="kf-placeholder">
        <ds-alert
          type="info"
          heading={`Scheduled for ${workshop.milestone}`}
          level={2}
          mods="kf-placeholder-alert"
        >
          <p>
            The <strong>{workshop.label}</strong> workshop shell is active and wired to{' '}
            <code>@keyforge/platform</code> ({state.runtime} runtime). Full interactive tooling
            arrives in this module&apos;s dedicated PR.
          </p>
        </ds-alert>

        <div class="kf-placeholder__grid">
          <ds-block block mods="kf-card">
            <div slot="header" class="kf-card__header">
              <ds-icon type={workshop.icon} />
              <h2 class="kf-card__title">Workshop Scope</h2>
            </div>
            <p class="kf-card__summary">{workshop.summary}</p>
            <div slot="footer" class="kf-card__footer">
              <ds-badge type="info">{workshop.id}</ds-badge>
              <ds-badge type="neutral">{workshop.milestone.split('—')[0]?.trim()}</ds-badge>
            </div>
          </ds-block>

          <ds-block block mods="kf-card">
            <div slot="header" class="kf-card__header">
              <ds-icon type="cog" />
              <h2 class="kf-card__title">Platform &amp; Local Toolchain</h2>
            </div>
            <ul class="kf-tool-list">
              <li class="kf-tool-row">
                <span class="kf-tool-row__name">Active Runtime</span>
                <ds-badge type={state.runtime === 'tauri' ? 'success' : 'info'}>
                  {state.runtime === 'tauri' ? 'Desktop Tauri v2' : 'Browser Web'}
                </ds-badge>
              </li>
              {this.renderToolStatus('kicad-cli', state.localTools.kicadCli)}
              {this.renderToolStatus('freerouting', state.localTools.freerouting)}
              {this.renderToolStatus('fastroute', state.localTools.fastroute)}
            </ul>
          </ds-block>
        </div>

        <ds-panel-group
          type="collapsible"
          label={`${workshop.label} roadmap details`}
          mods="kf-panel-group"
        >
          <ds-panel expanded={true} level={3} mods="kf-panel">
            <span slot="title">Planned Capabilities</span>
            <ul class="kf-capability-list">
              {workshop.capabilities.map((capability) => (
                <li key={capability}>{capability}</li>
              ))}
            </ul>
          </ds-panel>

          <ds-panel expanded={false} level={3} mods="kf-panel">
            <span slot="title">Architecture Notes</span>
            <p class="kf-panel__note">
              All file I/O, secret storage, HTTP requests, and local EDA binary invocations flow
              through <code>getPlatformBridge()</code> from <code>@keyforge/platform</code> so every
              workshop operates seamlessly in both browser Web and Tauri v2 Desktop builds.
            </p>
          </ds-panel>
        </ds-panel-group>
      </Host>
    );
  }
}

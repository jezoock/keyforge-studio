import { Component, Host, h } from '@stencil/core';
import {
  getWorkshopDefinition,
  setActiveWorkshop,
  state,
  toggleTheme,
  WORKSHOPS,
  type WorkshopId,
} from '../../global/app-store';

@Component({
  tag: 'kf-app',
  styleUrl: 'kf-app.scss',
  shadow: false,
})
export class KfApp {
  private mobileSidebarRef?: HTMLDsSidebarElement;

  private handleWorkshopClick = (event: MouseEvent, id: WorkshopId): void => {
    event.preventDefault();
    setActiveWorkshop(id);
    if (this.mobileSidebarRef?.isShown) {
      void this.mobileSidebarRef.hide();
    }
  };

  private handleThemeToggle = (): void => {
    toggleTheme();
  };

  private renderWorkshopNav(prefix: string) {
    return (
      <ds-nav label="Workshops" mods="kf-nav">
        {WORKSHOPS.map((workshop) => {
          const active = state.activeWorkshop === workshop.id;
          return (
            <ds-nav-item
              key={`${prefix}-${workshop.id}`}
              itemId={`${prefix}-${workshop.id}`}
              label={workshop.label}
              isActive={active}
              class="kf-nav-item"
            >
              <a
                href={`#${workshop.id}`}
                class={{
                  'kf-nav-link': true,
                  '--active': active,
                }}
                onClick={(event) => this.handleWorkshopClick(event, workshop.id)}
              >
                <ds-icon type={workshop.icon} />
                <span class="kf-nav-link__label">{workshop.shortLabel}</span>
                <span class="kf-nav-link__sub">{workshop.label}</span>
              </a>
            </ds-nav-item>
          );
        })}
      </ds-nav>
    );
  }

  render() {
    const activeWorkshop = getWorkshopDefinition(state.activeWorkshop);
    const isTauriRuntime = state.runtime === 'tauri';

    return (
      <Host class="kf-app">
        <header class="kf-app__header">
          <ds-title-bar mods="kf-topbar">
            <div slot="before" class="kf-topbar__brand">
              <ds-trigger
                target="#kf-mobile-sidebar"
                action="toggle"
                type="button"
                mods="sm,stl-2,kf-mobile-trigger"
                label="Open workshop navigation"
              >
                <ds-icon type="menu" />
              </ds-trigger>
              <div class="kf-brand-mark" aria-hidden="true">
                KF
              </div>
              <span class="kf-brand-title">KeyForge Studio</span>
              <ds-badge type="info" mods="kf-version-badge">
                v0.1
              </ds-badge>
            </div>

            <div class="kf-topbar__project">
              <span class="kf-project-label">Project</span>
              <strong class="kf-project-name">{state.projectName}</strong>
              <span class="kf-project-divider" aria-hidden="true">
                /
              </span>
              <span class="kf-project-workshop">{activeWorkshop.shortLabel}</span>
            </div>

            <div slot="after" class="kf-topbar__controls">
              <ds-badge type={isTauriRuntime ? 'success' : 'neutral'} mods="kf-runtime-badge">
                {isTauriRuntime ? 'Desktop Tauri' : 'Web'}
              </ds-badge>
              <div class="kf-theme-control">
                <span class="kf-theme-control__text" aria-hidden="true">
                  {state.theme === 'dark' ? 'Dark' : 'Light'}
                </span>
                <ds-toggle
                  type="switch"
                  name="studio-theme"
                  label="Toggle dark or light theme"
                  checked={state.theme === 'dark'}
                  onToggle={this.handleThemeToggle}
                />
              </div>
            </div>
          </ds-title-bar>
        </header>

        <ds-sidebar
          id="kf-mobile-sidebar"
          ref={(el) => {
            this.mobileSidebarRef = el;
          }}
          label="Workshop Navigation"
          hPos="left"
          vPos="top"
          mods="kf-mobile-sidebar"
        >
          <div class="kf-mobile-sidebar__header">
            <span class="kf-rail__title">Workshops</span>
            <ds-trigger
              target="#kf-mobile-sidebar"
              action="hide"
              type="button"
              mods="xs,stl-2"
              label="Close navigation"
            >
              <ds-icon type="cancel" />
            </ds-trigger>
          </div>
          {this.renderWorkshopNav('mobile')}
        </ds-sidebar>

        <div class="kf-app__body">
          <aside class="kf-app__rail" aria-label="Workshop Sidebar">
            <div class="kf-rail__section-title">Workshops</div>
            {this.renderWorkshopNav('rail')}
          </aside>

          <main class="kf-app__main" id="main-content">
            <ds-block section label={activeWorkshop.label} mods="full-width,kf-workshop-block">
              <div slot="header" class="kf-workshop-header">
                <ds-heading level={1} mods="kf-workshop-heading">
                  <h1>{activeWorkshop.label}</h1>
                  <p slot="sub-title">{activeWorkshop.milestone}</p>
                  <p slot="description">{activeWorkshop.summary}</p>
                </ds-heading>
              </div>

              <kf-workshop-placeholder workshopId={state.activeWorkshop} />
            </ds-block>
          </main>
        </div>
      </Host>
    );
  }
}

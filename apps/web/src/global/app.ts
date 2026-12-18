import 'dot-stash';
import { applyThemeToDocument, refreshLocalTools, state, syncWorkshopWithHash } from './app-store';

export default async function initApp(): Promise<void> {
  if (typeof window !== 'undefined') {
    syncWorkshopWithHash(window);
  }
  applyThemeToDocument(state.theme);
  void refreshLocalTools();
}

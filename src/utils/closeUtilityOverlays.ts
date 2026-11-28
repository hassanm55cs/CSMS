export function closeUtilityOverlays() {
  window.dispatchEvent(new CustomEvent('csms:exclusive-overlay-open', { detail: { source: 'header-action' } }));
}

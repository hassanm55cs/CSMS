import { createPortal } from 'react-dom';

export function UtilityOverlayScrim({ label, onClose }: { label: string; onClose: () => void }) {
  if (typeof document === 'undefined') return null;
  const host = document.querySelector('.app-shell') ?? document.body;
  return createPortal(
    <button type="button" className="utility-overlay-scrim" aria-label={`Close ${label}`} onClick={onClose} />,
    host,
  );
}

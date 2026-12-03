import { useState } from 'react';
import { Modal } from '../ui/Modal';
import { Icon } from '../ui/Icon';
import { useT } from '../../i18n/useT';

export function AIFab() {
  const t = useT();
  const [show, setShow] = useState(false);
  return (
    <>
      <button className="ai-fab md:hidden" onClick={() => setShow(true)} aria-label={t.aiAssistantTitle}><Icon name="sparkles" size={21} /></button>
      {show && (
        <Modal title={t.aiAssistantTitle} onClose={() => setShow(false)}>
          <div className="text-center py-8" style={{ color: 'var(--text-3)' }}>
            <div className="flex justify-center mb-3" style={{ color: 'var(--primary)' }}><Icon name="sparkles" size={40} /></div>
            <p className="font-medium" style={{ color: 'var(--text)' }}>{t.comingSoon}</p>
            <p className="text-sm mt-1">{t.aiComingSoonDesc}</p>
            <p className="text-xs mt-3 font-mono" style={{ color: 'var(--text-4)' }}>API: POST /api/v1/ai/diagnose</p>
          </div>
        </Modal>
      )}
    </>
  );
}

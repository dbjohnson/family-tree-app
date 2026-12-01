import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import familyContent from 'virtual:family-content';
import { setActiveFamilyContent } from './lib/familyContent.ts';
import './index.css';
import { App } from './App.tsx';

setActiveFamilyContent(familyContent);
if (typeof document !== 'undefined') {
  document.documentElement.dataset.palette = familyContent.config.theme || 'forest';

  // Ensure browser @page margins print on white paper even when dark mode is active
  let restoreDarkAfterPrint = false;
  window.addEventListener('beforeprint', () => {
    restoreDarkAfterPrint = document.documentElement.classList.contains('dark');
    if (restoreDarkAfterPrint) {
      document.documentElement.classList.remove('dark');
    }
  });
  window.addEventListener('afterprint', () => {
    if (restoreDarkAfterPrint) {
      document.documentElement.classList.add('dark');
      restoreDarkAfterPrint = false;
    }
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

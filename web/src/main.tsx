import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';

// الخطوط محلية (بدون الاعتماد على Google Fonts): Readex Pro للنصوص العربية والإنجليزية (خط متغيّر، الأوزان حتى 700)،
// و IBM Plex Mono للمبالغ فقط لأن أرقامه بعرض ثابت فتتراصف في الجداول (القاعدة 7).
import '@fontsource-variable/readex-pro';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-mono/600.css';

import './styles/index.css';

import { App } from './App';
import { AuthProvider } from './auth';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);

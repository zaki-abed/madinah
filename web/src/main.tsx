import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';

// الخطوط محلية (بدون الاعتماد على Google Fonts): Readex Pro للواجهة كلها (خط متغيّر)،
// و IBM Plex Sans للمبالغ فقط: أرقامه بعرض واحد فتتراصف في الجداول، وأرقام Readex متفاوتة العرض (القاعدة 7).
import '@fontsource-variable/readex-pro';
import '@fontsource/ibm-plex-sans/400.css';
import '@fontsource/ibm-plex-sans/500.css';
import '@fontsource/ibm-plex-sans/600.css';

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

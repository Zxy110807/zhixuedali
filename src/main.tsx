import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import '@fontsource/noto-sans-sc/chinese-simplified-400.css';
import '@fontsource/noto-sans-sc/chinese-simplified-700.css';
import '@fontsource/noto-sans-sc/chinese-simplified-900.css';
import '@fontsource/barlow-condensed/700.css';
import './styles.css';
import App from './App';
import { AppProvider } from './lib/store';
import { GestureProvider } from './lib/gesture';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '') || '/'}>
      <AppProvider>
        <GestureProvider>
          <App />
        </GestureProvider>
      </AppProvider>
    </BrowserRouter>
  </StrictMode>,
);

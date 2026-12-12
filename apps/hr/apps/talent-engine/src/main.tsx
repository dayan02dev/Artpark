import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClientProvider } from '@tanstack/react-query';
import { BrowserRouter } from 'react-router-dom';
import './index.css';
import { App } from './App';
import { queryClient } from './lib/queryClient';
import { AuthProvider } from './auth/AuthContext';

/**
 * Talent Engine entry. Talks to the real API (VITE_API_BASE_URL, default
 * http://localhost:4000/api/v1). The auth-OTP and public-roles endpoints are live on the server
 * (tasks 1.A.1 / 1.A.2), so there is no dev mock layer — `npm run dev` runs the API alongside.
 */
const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('#root not found');
createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter
          basename={import.meta.env.BASE_URL.replace(/\/$/, '')}
          future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
        >
          <App />
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);

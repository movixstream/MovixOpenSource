import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  broadcastAuthChange,
  clearPendingAuthAction,
  getPendingAuthAction,
  persistResolvedSession,
} from '../utils/accountAuth';
import { getSessionCreationHeaders } from '../utils/sessionClientId';

const AppleAuth: React.FC = () => {
  const [error, setError] = useState('');
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    let alive = true;

    const run = async () => {
      const params = new URLSearchParams(location.hash.slice(1));
      const idToken = params.get('id_token');
      const state = params.get('state');
      const nonce = sessionStorage.getItem('apple_oauth_nonce');
      const expectedState = sessionStorage.getItem('apple_oauth_state');
      let appleUser: Record<string, unknown> | null = null;
      try {
        const rawUser = params.get('user');
        if (rawUser) appleUser = JSON.parse(rawUser);
      } catch { /* Apple first-login profile is optional. */ }

      history.replaceState(null, '', location.pathname);
      sessionStorage.removeItem('apple_oauth_nonce');
      sessionStorage.removeItem('apple_oauth_state');
      if (!idToken || !state || state !== expectedState) {
        setError('Échec de vérification de la réponse Apple');
        return;
      }

      try {
        const pending = getPendingAuthAction();
        const body = { id_token: idToken, nonce, user: appleUser };
        if (pending?.type === 'link' && pending.provider === 'apple') {
          const token = localStorage.getItem('auth_token');
          if (!token) throw new Error('Session requise pour lier le compte Apple');
          const response = await fetch(`${import.meta.env.VITE_MAIN_API}/api/auth/links/apple`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify(body),
          });
          const payload = await response.json();
          if (!response.ok || !payload.success) throw new Error(payload.error || 'Liaison Apple impossible');
          clearPendingAuthAction();
          location.href = pending.returnTo || '/settings#accounts';
          return;
        }

        const response = await fetch(`${import.meta.env.VITE_MAIN_API}/api/auth/apple/verify`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...getSessionCreationHeaders() },
          body: JSON.stringify(body),
        });
        const payload = await response.json();
        if (!response.ok || !payload.success) throw new Error(payload.error || 'Connexion Apple échouée');
        persistResolvedSession('apple', payload);
        clearPendingAuthAction();
        broadcastAuthChange();
        const returnTo = pending?.type === 'oauth-authorize' ? pending.returnTo : '/';
        location.href = returnTo || '/';
      } catch (cause) {
        if (alive) setError(cause instanceof Error ? cause.message : 'Erreur Apple');
      }
    };

    void run();
    return () => { alive = false; };
  }, []);

  return (
    <div className="min-h-screen bg-black text-white grid place-items-center p-6">
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="rounded-2xl border border-white/15 bg-zinc-950 p-8 text-center">
        <h1 className="text-xl font-semibold">{error || 'Vérification de votre compte Apple…'}</h1>
      </motion.div>
    </div>
  );
};

export default AppleAuth;

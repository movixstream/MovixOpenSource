import { APPLE_CONFIG } from '../config/apple';
import { clearPendingAuthAction, setPendingAuthAuthorize, setPendingAuthLink } from '../utils/accountAuth';
export const appleAuth = { login(options: { mode?: 'login'|'link'|'authorize'; returnTo?: string; clientId?: string } = {}) {
 if (options.mode === 'link') setPendingAuthLink('apple', options.returnTo); else if(options.mode === 'authorize') setPendingAuthAuthorize(options.returnTo || `${location.pathname}${location.search}`, options.clientId); else clearPendingAuthAction();
 const state = crypto.randomUUID(); const nonce = crypto.randomUUID(); sessionStorage.setItem('apple_oauth_state', state); sessionStorage.setItem('apple_oauth_nonce', nonce);
 const url = new URL('https://appleid.apple.com/auth/authorize'); url.search = new URLSearchParams({ client_id: APPLE_CONFIG.CLIENT_ID, redirect_uri: APPLE_CONFIG.REDIRECT_URI, response_type: 'code id_token', response_mode: 'fragment', scope: 'name email', state, nonce }).toString(); location.assign(url.toString());
} };

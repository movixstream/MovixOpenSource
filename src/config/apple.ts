const getRedirectUri = (): string =>
  import.meta.env.VITE_APPLE_REDIRECT_URI || `${window.location.origin}/auth/apple`;

export const APPLE_CONFIG = {
  CLIENT_ID: import.meta.env.VITE_APPLE_CLIENT_ID || '',
  get REDIRECT_URI(): string {
    return getRedirectUri();
  },
};

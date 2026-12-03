import { RisuAPI } from "../api";
import { AccountManager, type Account } from "../accounts";
import { AccountAuthError } from '../shared/errors';
const CLIENT_ID =
  '1071006060591-tmhssin2h21lcre235vtolojh4g403ep.apps.googleusercontent.com';
const CLIENT_SECRET = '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';
const SCOPES = [
  'https://www.googleapis.com/auth/cloud-platform',
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/cclog',
  'https://www.googleapis.com/auth/experimentsandconfigs',
].join(' ');







function base64UrlEncode(array: Uint8Array): string {
    let binary = '';
    const len = array.byteLength;
    for (let i = 0; i < len; i++) {
        binary += String.fromCharCode(array[i]);
    }
    return btoa(binary)
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=/g, '');
}

function getCrypto(): any {
    if (typeof window !== 'undefined' && window.crypto) {
        return window.crypto;
    }
    if (typeof globalThis !== 'undefined' && globalThis.crypto) {
        return globalThis.crypto;
    }
    if (typeof crypto !== 'undefined') {
        return crypto;
    }
    return null;
}

function getRandomValues(array: Uint8Array): Uint8Array {
    const c = getCrypto();
    if (c && typeof c.getRandomValues === 'function') {
        c.getRandomValues(array);
    } else {
        throw new Error('Secure random number generation is unavailable.');
    }
    return array;
}

function generateCodeVerifier(): string {
    const array = new Uint8Array(32);
    getRandomValues(array);
    return base64UrlEncode(array);
}

async function generateCodeChallenge(verifier: string): Promise<string> {
    const encoder = new TextEncoder();
    const data = encoder.encode(verifier);
    const c = getCrypto();
    if (c && c.subtle && typeof c.subtle.digest === 'function') {
        const hashBuffer = await c.subtle.digest('SHA-256', data);
        return base64UrlEncode(new Uint8Array(hashBuffer));
    }
    throw new Error('Web Crypto Subtle digest (SHA-256) is not supported in this environment.');
}

function generateState(): string {
    const array = new Uint8Array(16);
    getRandomValues(array);
    return base64UrlEncode(array);
}

export class AuthManager {
    private static refreshes = new Map<string, Promise<string>>();
    private static loginPending: Promise<string> | undefined;

    static async isLoggedIn(): Promise<boolean> {
        const state = await AccountManager.read();
        return state.accounts.some(account => account.id === state.activeAccountId);
    }

    static async getAccessToken(accountId?: string, forceRefresh = false): Promise<string> {
        const account = await AccountManager.require(accountId);
        if (!forceRefresh && account.accessToken && Date.now() + 60_000 < Date.parse(account.expiresAt)) return account.accessToken;
        const pending = this.refreshes.get(account.id);
        if (pending) return pending;
        const refresh = this.refreshAccount(account);
        this.refreshes.set(account.id, refresh);
        try { return await refresh; }
        finally { if (this.refreshes.get(account.id) === refresh) this.refreshes.delete(account.id); }
    }

    private static async tokenRequest(params: URLSearchParams): Promise<any> {
        params.set('client_id', CLIENT_ID);
        params.set('client_secret', CLIENT_SECRET);
        const response = await RisuAPI.nativeFetch('https://oauth2.googleapis.com/token', {
            method: 'POST', signal: AbortSignal.timeout(30_000), headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: params.toString(),
        });
        if (!response.ok) {
            let code = '';
            try { code = (await response.json()).error; } catch { /* Status still identifies an authentication failure. */ }
            throw new AccountAuthError(response.status === 401 || code === 'invalid_grant', response.status);
        }
        const tokens = await response.json();
        if (typeof tokens.access_token !== 'string' || !tokens.access_token || !Number.isFinite(Number(tokens.expires_in)) || Number(tokens.expires_in) <= 0) {
            throw new Error('Invalid Google authentication response.');
        }
        return tokens;
    }

    private static async refreshAccount(account: Account): Promise<string> {
        if (!account.refreshToken) throw new AccountAuthError(true);
        const tokens = await this.tokenRequest(new URLSearchParams({ refresh_token: account.refreshToken, grant_type: 'refresh_token' }));
        await AccountManager.update(account.id, {
            accessToken: tokens.access_token,
            refreshToken: tokens.refresh_token || account.refreshToken,
            expiresAt: new Date(Date.now() + Number(tokens.expires_in) * 1000).toISOString(),
        }, account);
        return tokens.access_token;
    }

    static async login(): Promise<string> {
        if (this.loginPending) return this.loginPending;
        const login = this.addGoogleAccount();
        this.loginPending = login;
        try { return await login; }
        finally { this.loginPending = undefined; }
    }

    private static async addGoogleAccount(): Promise<string> {
        const verifier = generateCodeVerifier();
        const challenge = await generateCodeChallenge(verifier);
        const state = generateState();
        const redirectUri = 'http://localhost:3000/oauth2callback';
        const query = new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: redirectUri, response_type: 'code', scope: SCOPES,
            access_type: 'offline', prompt: 'consent select_account', code_challenge: challenge, code_challenge_method: 'S256', state });
        const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?${query}`;
        const { popupStore } = await import('../ui/popup/store');
        const pastedUrl = await popupStore.prompt(`Copy the Google login URL below into a new browser tab, choose an account, then paste the FULL redirected URL here.
<a href="${authUrl}" target="_blank" class="block p-2 bg-zinc-950 rounded border border-zinc-800 break-all select-all cursor-pointer font-mono text-xs my-2 text-zinc-400 hover:text-zinc-300">${authUrl}</a>`, '');
        if (!pastedUrl) throw new Error('Login cancelled.');
        let code: string | null = null;
        try {
            const callback = new URL(pastedUrl.trim());
            if (callback.origin !== new URL(redirectUri).origin || callback.pathname !== '/oauth2callback'
                || callback.searchParams.get('state') !== state || callback.searchParams.has('error')) throw new Error();
            code = callback.searchParams.get('code');
            if (!code || code.length < 10) throw new Error();
        } catch { throw new Error('Invalid login callback URL.'); }
        const tokens = await this.tokenRequest(new URLSearchParams({ code, redirect_uri: redirectUri, grant_type: 'authorization_code', code_verifier: verifier }));
        // Resolve identity before committing credentials. Cancelled/failed logins leave existing accounts intact.
        const profile = await this.loadProfile(tokens.access_token);
        if (!profile.id || !profile.email) throw new Error('Google did not return an account identity. Please sign in again.');
        return AccountManager.add({
            id: crypto.randomUUID(), googleId: profile.id, email: profile.email,
            name: profile.name || profile.email, picture: profile.picture || '',
            accessToken: tokens.access_token, refreshToken: tokens.refresh_token || '',
            expiresAt: new Date(Date.now() + Number(tokens.expires_in) * 1000).toISOString(),
            projectId: '', serviceTier: '', optOut: false, creditOverage: false,
        });
    }

    static async logout(): Promise<void> {
        const account = await AccountManager.require();
        await AccountManager.remove(account.id);
    }

    private static async loadProfile(token: string): Promise<any> {
        const response = await RisuAPI.nativeFetch('https://www.googleapis.com/oauth2/v1/userinfo?alt=json', {
            signal: AbortSignal.timeout(30_000), headers: { Authorization: `Bearer ${token}` },
        });
        if (!response.ok) throw new Error(`Failed to load Google profile (HTTP ${response.status}).`);
        return response.json();
    }

    static async fetchUserProfile(accountId?: string): Promise<{ name: string; email: string; picture: string }> {
        const account = await AccountManager.require(accountId);
        const token = await this.getAccessToken(account.id);
        const profile = await this.loadProfile(token);
        if ((account.googleId && profile.id !== account.googleId) || (account.email && profile.email?.toLowerCase() !== account.email.toLowerCase())) {
            throw new Error('Google account identity did not match the saved account.');
        }
        await AccountManager.update(account.id, { googleId: profile.id || account.googleId, email: profile.email || account.email,
            name: profile.name || profile.email || account.name, picture: profile.picture || '' });
        return { name: profile.name || profile.email || account.name, email: profile.email || account.email, picture: profile.picture || '' };
    }
}

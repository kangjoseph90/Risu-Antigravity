import { AuthManager } from '../auth';
import { readAccountTier } from '../accounts/tiers';
import { AccountManager } from '../accounts';
import { RisuAPI } from '../api';
import type { NativeFetchArgs, GlobalFetchArgs, GlobalFetchResult } from '../api';
import { CLI_USER_AGENT, CATALOG_USER_AGENT, getGenerationUserAgent } from './client';
import { AccountAuthError } from '../shared/errors';
import { checkAborted } from '../shared/abort';
const ANTIGRAVITY_ENDPOINT = 'https://daily-cloudcode-pa.googleapis.com/v1internal';

const metadata = { ide_type: 'ANTIGRAVITY', ide_version: '2.5.5', ide_name: 'antigravity' };

export class AntigravityManager {
    private static initializations = new Map<string, Promise<string>>();

    static async ensureInitialized(accountId?: string): Promise<string> {
        const account = await AccountManager.require(accountId);
        if (account.projectId) return account.projectId;
        const pending = this.initializations.get(account.id);
        if (pending) return pending;
        const operation = this.initializeUser(account.id);
        this.initializations.set(account.id, operation);
        try { return await operation; }
        finally { if (this.initializations.get(account.id) === operation) this.initializations.delete(account.id); }
    }

    private static async initializeUser(accountId: string): Promise<string> {
        const data = await this.loadAccountData(accountId);
        let projectId = typeof data.cloudaicompanionProject === 'string' ? data.cloudaicompanionProject : data.cloudaicompanionProject?.id;
        let tierInfo = readAccountTier(data) || { serviceTier: '', serviceTierId: '' };
        let serviceTier = tierInfo.serviceTier;
        if (!projectId) {
            const tier = data.allowedTiers?.find((item: any) => item.isDefault);
            if (!tier?.id) throw new Error('No Antigravity project is available for this account.');
            // Bound onboarding; an incomplete operation must not hang a chat forever.
            for (let attempt = 0; attempt < 15 && !projectId; attempt++) {
                const operation = await this.fetchAntigravity('onboardUser', { tier_id: tier.id, metadata }, accountId);
                if (operation.done) projectId = operation.response?.cloudaicompanionProject?.id;
                else await new Promise(resolve => setTimeout(resolve, 2000));
            }
            serviceTier ||= tier.name || tier.id;
        }
        if (!projectId) throw new Error('Antigravity account initialization did not finish. Please try again.');
        await AccountManager.update(accountId, { projectId, serviceTier, serviceTierId: tierInfo.serviceTierId });
        const account = await AccountManager.require(accountId);
        if (!account.optOut) {
            try {
                await this.fetchAntigravity('setUserSettings', { user_settings: {} }, accountId);
                await AccountManager.update(accountId, { optOut: true });
            } catch { /* Account initialization can succeed even when this settings request fails. */ }
        }
        return projectId;
    }

    static async fetchAvailableModels(accountId?: string): Promise<any> {
        const account = await AccountManager.require(accountId);
        const projectId = await this.ensureInitialized(account.id);
        return this.fetchAntigravity('fetchAvailableModels', { project: projectId }, account.id, CATALOG_USER_AGENT);
    }

    static async loadAccountData(accountId?: string): Promise<any> {
        const account = await AccountManager.require(accountId);
        const data = await this.fetchAntigravity('loadCodeAssist', { metadata }, account.id);
        const tierInfo = readAccountTier(data);
        if (tierInfo && (tierInfo.serviceTier !== account.serviceTier || tierInfo.serviceTierId !== account.serviceTierId)) await AccountManager.update(account.id, tierInfo);
        return data;
    }

    static async fetchUserQuotaSummary(accountId?: string): Promise<any> {
        const account = await AccountManager.require(accountId);
        const projectId = await this.ensureInitialized(account.id);
        return this.fetchAntigravity('retrieveUserQuotaSummary', { project: projectId }, account.id, CLI_USER_AGENT);
    }

    private static async fetchAntigravity(path: string, body: any, accountId: string,
        userAgent = 'antigravity/2.5.5 windows/amd64 google-api-nodejs-client/10.3.0'): Promise<any> {
        const token = await AuthManager.getAccessToken(accountId);
        const send = (accessToken: string) => RisuAPI.risuFetch(`${ANTIGRAVITY_ENDPOINT}:${path}`, {
            method: 'POST', abortSignal: AbortSignal.timeout(30_000), headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json',
                'User-Agent': userAgent, 'x-goog-api-client': 'gl-node/22.21.1' }, body,
        });
        let response = await send(token);
        if (response.status === 401) response = await send(await AuthManager.getAccessToken(accountId, true));
        if (response.status === 401) throw new AccountAuthError(true);
        if (!response.ok) throw new Error(`Antigravity API error (HTTP ${response.status}).`);
        return response.data;
    }

    /** Capture identity once, before token refresh or project initialization can yield to a manual switch. */
    private static async requestContext(accountId?: string) {
        const account = await AccountManager.require(accountId);
        const projectId = await this.ensureInitialized(account.id);
        const token = await AuthManager.getAccessToken(account.id);
        return { projectId, token };
    }

    static async nativeFetchAntigravity(path: string, args: NativeFetchArgs, accountId?: string): Promise<Response> {
        checkAborted(args.signal);
        const context = await this.requestContext(accountId);
        checkAborted(args.signal);
        const parsed = typeof args.body === 'string' ? JSON.parse(args.body) : undefined;
        if (!parsed || typeof parsed !== 'object') throw new Error('Invalid Antigravity request body.');
        // Credit overage is retired, including values supplied by old settings or callers.
        const { enabledCreditTypes: _credits, ...body } = parsed;
        return RisuAPI.nativeFetch(`${ANTIGRAVITY_ENDPOINT}:${path}`, {
            ...args,
            headers: { ...args.headers, Authorization: `Bearer ${context.token}`, 'User-Agent': getGenerationUserAgent(body.model) },
            body: JSON.stringify({ ...body, project: context.projectId }),
        });
    }

    static async risuFetchAntigravity(path: string, args: GlobalFetchArgs = {}, accountId?: string): Promise<GlobalFetchResult> {
        checkAborted(args.abortSignal);
        const context = await this.requestContext(accountId);
        checkAborted(args.abortSignal);
        if (!args.body || typeof args.body !== 'object') throw new Error('Invalid Antigravity request body.');
        const { enabledCreditTypes: _credits, ...body } = args.body;
        return RisuAPI.risuFetch(`${ANTIGRAVITY_ENDPOINT}:${path}`, {
            ...args,
            headers: { ...args.headers, Authorization: `Bearer ${context.token}`, 'User-Agent': getGenerationUserAgent(args.body.model) },
            body: { ...body, project: context.projectId },
        });
    }
}

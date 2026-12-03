import { RisuAPI } from '../api';
import { ACCOUNTS } from '../plugin';
import { AppEvent, eventEmitter } from '../shared/events';
import { defaultRouting, parseRoutingSettings, type RoutingMode, type RoutingSettings } from './routing-settings';

export interface Account {
    id: string;
    googleId: string;
    email: string;
    name: string;
    picture: string;
    accessToken: string;
    refreshToken: string;
    expiresAt: string;
    projectId: string;
    serviceTier: string;
    serviceTierId?: string;
    optOut: boolean;
    creditOverage: boolean;
}
export type AccountSummary = Omit<Account, 'accessToken' | 'refreshToken' | 'expiresAt'>;
export interface AccountState {
    version: 1;
    activeAccountId: string | null;
    accounts: Account[];
    routing?: RoutingSettings;
}
const emptyState = (): AccountState => ({ version: 1, activeAccountId: null, accounts: [] });
const stringFields = ['id', 'googleId', 'email', 'name', 'picture', 'accessToken', 'refreshToken', 'expiresAt', 'projectId', 'serviceTier'] as const;

export function parseAccountState(raw: unknown): AccountState {
    if (raw === undefined || raw === '' || raw === 'undefined') return emptyState();
    let state: any;
    try { state = typeof raw === 'string' ? JSON.parse(raw) : raw; }
    catch { throw new Error('Invalid account settings.'); }
    if (!state || state.version !== 1 || !Array.isArray(state.accounts)) throw new Error('Invalid account settings.');
    const ids = new Set<string>();
    const identities = new Set<string>();
    const accounts = state.accounts.map((item: any) => {
        if (!item || stringFields.some(key => typeof item[key] !== 'string') || !item.id
            || typeof item.optOut !== 'boolean' || typeof item.creditOverage !== 'boolean'
            || (item.serviceTierId !== undefined && typeof item.serviceTierId !== 'string') || ['__proto__', 'prototype', 'constructor'].includes(item.id) || ids.has(item.id)) throw new Error('Invalid account settings.');
        ids.add(item.id);
        const identity = item.googleId || item.email.toLowerCase();
        if (identity && identities.has(identity)) throw new Error('Duplicate account in settings.');
        if (identity) identities.add(identity);
        const account = Object.fromEntries(stringFields.map(key => [key, item[key]]));
        return { ...account, serviceTierId: item.serviceTierId || '', optOut: item.optOut, creditOverage: item.creditOverage } as Account;
    });
    if (state.activeAccountId !== null && (typeof state.activeAccountId !== 'string' || !ids.has(state.activeAccountId))) {
        throw new Error('Invalid active account in settings.');
    }
    return { version: 1, activeAccountId: state.activeAccountId, accounts,
        ...(state.routing === undefined ? {} : { routing: parseRoutingSettings(state.routing, ids) }) };
}

/** Old flat arguments are converted only by the explicit settings import/restore path. */
export function accountsFromBackup(data: Record<string, string>): AccountState | undefined {
    if (Object.prototype.hasOwnProperty.call(data, ACCOUNTS) && data[ACCOUNTS] && data[ACCOUNTS] !== 'undefined') return parseAccountState(data[ACCOUNTS]);
    if (!Object.prototype.hasOwnProperty.call(data, 'is_logged_in') && !Object.prototype.hasOwnProperty.call(data, 'refresh_token') && !Object.prototype.hasOwnProperty.call(data, 'access_token')) return undefined;
    const state = emptyState();
    const value = (key: string) => data[key] && data[key] !== 'undefined' ? data[key] : '';
    if (Number(data.is_logged_in) !== 1 || (!value('refresh_token') && !value('access_token'))) return state;
    const account: Account = {
        id: crypto.randomUUID(), googleId: '', email: '', name: 'Imported account', picture: '',
        accessToken: value('access_token'), refreshToken: value('refresh_token'), expiresAt: value('access_token_expires'),
        projectId: value('project_id'), serviceTier: value('service_tier'), optOut: Number(data.opt_out) === 1,
        creditOverage: Number(data.credit_overage) === 1,
    };
    return { version: 1, activeAccountId: account.id, accounts: [account] };
}

export class AccountManager {
    private static writes: Promise<unknown> = Promise.resolve();

    static async read(): Promise<AccountState> {
        await this.writes.catch(() => {});
        return this.readStored();
    }
    private static async readStored(): Promise<AccountState> {
        return parseAccountState(await RisuAPI.getArg(ACCOUNTS));
    }
    static async require(accountId?: string): Promise<Account> {
        const state = await this.read();
        const account = state.accounts.find(item => item.id === (accountId ?? state.activeAccountId));
        if (!account) throw new Error('Select an account in Antigravity settings, or add an account.');
        return account;
    }
    static async list(): Promise<{ accounts: AccountSummary[]; activeAccountId: string | null; routing?: RoutingSettings }> {
        const state = await this.read();
        return { activeAccountId: state.activeAccountId, routing: state.routing || defaultRouting(), accounts: state.accounts.map(({ accessToken, refreshToken, expiresAt, ...summary }) => summary) };
    }
    private static mutate<T>(change: (state: AccountState) => T): Promise<T> {
        const operation = this.writes.catch(() => {}).then(async () => {
            const state = await this.readStored();
            const result = change(state);
            await RisuAPI.setArg(ACCOUNTS, JSON.stringify(parseAccountState(state)));
            eventEmitter.emit(AppEvent.ACCOUNTS_CHANGED);
            return result;
        });
        this.writes = operation.catch(() => {});
        return operation;
    }
    static async replace(state: AccountState): Promise<void> {
        const validated = parseAccountState(state);
        const operation = this.writes.catch(() => {}).then(async () => {
            await RisuAPI.setArg(ACCOUNTS, JSON.stringify(validated));
            eventEmitter.emit(AppEvent.ACCOUNTS_CHANGED);
        });
        this.writes = operation.catch(() => {});
        await operation;
    }
    static async add(account: Account): Promise<string> {
        const id = await this.mutate(state => {
            const existing = state.accounts.find(item => (account.googleId && item.googleId === account.googleId)
                || ((!account.googleId || !item.googleId) && account.email && item.email.toLowerCase() === account.email.toLowerCase()));
            if (existing) {
                Object.assign(existing, account, { id: existing.id, refreshToken: account.refreshToken || existing.refreshToken,
                    projectId: existing.projectId, serviceTier: existing.serviceTier, serviceTierId: existing.serviceTierId, optOut: existing.optOut, creditOverage: existing.creditOverage });
            } else state.accounts.push({ ...account });
            state.activeAccountId = existing?.id ?? account.id;
            return state.activeAccountId;
        });
        eventEmitter.emit(AppEvent.ACCOUNT_SIGNED_IN, id);
        return id;
    }
    static async update(accountId: string, patch: Partial<Omit<Account, 'id'>>, expected?: Pick<Account, 'accessToken' | 'refreshToken'>): Promise<void> {
        await this.mutate(state => {
            const account = state.accounts.find(item => item.id === accountId);
            if (!account || (expected && (account.refreshToken !== expected.refreshToken || account.accessToken !== expected.accessToken))) {
                throw new Error('Account changed while the operation was running. Please try again.');
            }
            Object.assign(account, patch);
        });
    }
    static async activate(accountId: string): Promise<void> {
        await this.mutate(state => {
            if (!state.accounts.some(item => item.id === accountId)) throw new Error('Account no longer exists.');
            state.activeAccountId = accountId;
        });
        eventEmitter.emit(AppEvent.ACCOUNT_SELECTED, accountId);
    }
    static async setRoutingMode(mode: RoutingMode): Promise<void> {
        await this.mutate(state => { state.routing = { ...(state.routing || defaultRouting()), mode }; });
    }
    static async setRoutingIncluded(accountId: string, included: boolean): Promise<void> {
        await this.mutate(state => {
            if (!state.accounts.some(account => account.id === accountId)) throw new Error('Account no longer exists.');
            const routing = state.routing || defaultRouting();
            const excluded = new Set(routing.excludedAccountIds);
            if (included) excluded.delete(accountId); else excluded.add(accountId);
            state.routing = { ...routing, excludedAccountIds: [...excluded] };
        });
    }
    static async remove(accountId: string): Promise<void> {
        await this.mutate(state => {
            state.accounts = state.accounts.filter(item => item.id !== accountId);
            // Removing the active account never silently selects a different identity.
            if (state.activeAccountId === accountId) state.activeAccountId = null;
        });
    }
    static async flush(): Promise<void> { await this.writes; }
}

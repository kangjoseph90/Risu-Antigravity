import { writable } from 'svelte/store';
import { AccountManager, type AccountSummary } from './index';
import { AuthManager } from '../auth';
import { AntigravityManager } from '../antigravity';
import { parseModelCatalog, type ModelCatalog } from '../model/catalog';
import { parseQuotaGroups, type QuotaGroup } from './usage';
import { AppEvent, eventEmitter } from '../shared/events';
import { defaultRouting, type RoutingSettings } from './routing-settings';
import { AccountAuthError } from '../shared/errors';

export const USAGE_REFRESH_MS = 60_000;
export const CATALOG_REFRESH_MS = 5 * 60_000;
export interface AccountStatus {
    quota?: QuotaGroup[];
    quotaUpdatedAt?: number;
    quotaError?: string;
    catalog?: ModelCatalog;
    catalogUpdatedAt?: number;
    catalogError?: string;
    loading: boolean;
    authRequired?: boolean;
}
export interface MonitorState {
    accounts: AccountSummary[];
    activeAccountId: string | null;
    statuses: Record<string, AccountStatus>;
    routing: RoutingSettings;
    error?: string;
}
interface MonitorDependencies {
    list: typeof AccountManager.list;
    profile: typeof AuthManager.fetchUserProfile;
    quota: typeof AntigravityManager.fetchUserQuotaSummary;
    catalog: typeof AntigravityManager.fetchAvailableModels;
    tier: typeof AntigravityManager.loadAccountData;
    now: () => number;
}
const defaults: MonitorDependencies = {
    list: () => AccountManager.list(), profile: id => AuthManager.fetchUserProfile(id),
    quota: id => AntigravityManager.fetchUserQuotaSummary(id), catalog: id => AntigravityManager.fetchAvailableModels(id),
    tier: id => AntigravityManager.loadAccountData(id), now: () => Date.now(),
};

/** The cache contains display data and allowed model IDs only, never OAuth credentials. */
export class AccountMonitor {
    private state: MonitorState = { accounts: [], activeAccountId: null, statuses: {}, routing: defaultRouting() };
    private store = writable(this.state);
    readonly subscribe = this.store.subscribe;
    private pending = new Map<string, Promise<void>>();
    private profiled = new Set<string>();
    private lastAttempt = new Map<string, number>();
    private epochs = new Map<string, object>();
    private timer: ReturnType<typeof setInterval> | undefined;
    private running = false;
    private revision = 0;
    private listRequest = 0;
    constructor(private deps: MonitorDependencies = defaults) {}
    private emit() { this.store.set({ ...this.state, statuses: { ...this.state.statuses } }); }
    private changed = () => { void this.refresh(); };
    private restored = () => {
        this.revision++;
        this.epochs.clear(); this.pending.clear(); this.profiled.clear(); this.lastAttempt.clear();
        this.state.statuses = {}; this.emit();
        void this.refresh();
    };
    private visibility = () => { if (typeof document === 'undefined' || !document.hidden) void this.refresh(); };
    start(): void {
        if (this.running) return;
        this.running = true;
        eventEmitter.on(AppEvent.ACCOUNTS_CHANGED, this.changed);
        eventEmitter.on(AppEvent.BACKUP_RESTORE, this.restored);
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.visibility);
        this.timer = setInterval(this.visibility, USAGE_REFRESH_MS);
        void this.refresh();
    }
    stop(): void {
        this.running = false; this.revision++;
        if (this.timer) clearInterval(this.timer);
        this.timer = undefined; this.epochs.clear(); this.pending.clear(); this.lastAttempt.clear();
        this.state.statuses = {};
        eventEmitter.off(AppEvent.ACCOUNTS_CHANGED, this.changed);
        eventEmitter.off(AppEvent.BACKUP_RESTORE, this.restored);
        if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.visibility);
    }
    async refresh(force = false): Promise<void> {
        const revision = this.revision;
        const request = ++this.listRequest;
        try {
            const listed = await this.deps.list();
            if (revision !== this.revision || request !== this.listRequest) return;
            this.state.accounts = listed.accounts; this.state.activeAccountId = listed.activeAccountId; this.state.error = undefined;
            this.state.routing = listed.routing || defaultRouting();
            const ids = new Set(listed.accounts.map(a => a.id));
            for (const id of Object.keys(this.state.statuses)) if (!ids.has(id)) {
                this.epochs.delete(id); this.pending.delete(id); this.profiled.delete(id); this.lastAttempt.delete(id);
                delete this.state.statuses[id];
            }
            for (const account of listed.accounts) if (!this.epochs.has(account.id)) this.epochs.set(account.id, {});
            this.emit();
            await Promise.all(listed.accounts.map(account => this.refreshAccount(account, force)));
        } catch { if (revision === this.revision) { this.state.error = 'Could not load accounts.'; this.emit(); } }
    }
    private refreshAccount(account: AccountSummary, force: boolean): Promise<void> {
        const id = account.id;
        const existing = this.pending.get(id); if (existing) return existing;
        const now = this.deps.now();
        const previous = this.state.statuses[id];
        if (!force && this.lastAttempt.has(id) && now - this.lastAttempt.get(id)! < USAGE_REFRESH_MS) return Promise.resolve();
        this.lastAttempt.set(id, now);
        const epoch = this.epochs.get(id);
        const valid = () => epoch === this.epochs.get(id);
        this.state.statuses[id] = { ...previous, loading: true }; this.emit();
        const update = (patch: Partial<AccountStatus>) => { if (valid()) { this.state.statuses[id] = { ...this.state.statuses[id], ...patch }; this.emit(); } };
        const quota = this.deps.quota(id).then(data => update({ quota: parseQuotaGroups(data), quotaUpdatedAt: this.deps.now(), quotaError: undefined, authRequired: false }))
            .catch(error => update({ quotaError: 'Usage could not be refreshed.', ...(error instanceof AccountAuthError && error.needsLogin ? { authRequired: true } : {}) }));
        const catalogDue = force || !previous?.catalogUpdatedAt || now - previous.catalogUpdatedAt >= CATALOG_REFRESH_MS;
        const catalog = catalogDue ? this.deps.catalog(id).then(data => update({ catalog: parseModelCatalog(data), catalogUpdatedAt: this.deps.now(), catalogError: undefined, authRequired: false }))
            .catch(error => update({ catalogError: 'Models could not be refreshed.', ...(error instanceof AccountAuthError && error.needsLogin ? { authRequired: true } : {}) })) : Promise.resolve();
        const tier = catalogDue ? this.deps.tier(id).catch(() => {}) : Promise.resolve();
        const profile = this.profiled.has(id) ? Promise.resolve() : this.deps.profile(id).then(() => { if (valid()) this.profiled.add(id); }).catch(() => {});
        const operation = Promise.all([quota, catalog, tier, profile]).then(async () => {
            if (!valid()) return;
            // Re-read only summaries after profile/tier updates; never trigger another network refresh here.
            const request = ++this.listRequest;
            const listed = await this.deps.list();
            if (valid() && request === this.listRequest) { this.state.accounts = listed.accounts; this.state.activeAccountId = listed.activeAccountId; this.state.routing = listed.routing || defaultRouting(); }
            update({ loading: false });
        }).catch(() => update({ loading: false }));
        this.pending.set(id, operation);
        void operation.finally(() => { if (this.pending.get(id) === operation) this.pending.delete(id); });
        return operation;
    }
}
export const accountMonitor = new AccountMonitor();

<script lang="ts">
    import { createEventDispatcher, onMount, onDestroy } from 'svelte';
    import { AccountManager, type AccountSummary } from '../../accounts';
    import { AuthManager } from '../../auth';
    import { AntigravityManager } from '../../antigravity';
    import { AppEvent, eventEmitter } from '../../shared/events';
    import { confirm } from '../popup';

    const dispatch = createEventDispatcher();
    let accounts: AccountSummary[] = [];
    let activeAccountId: string | null = null;
    let busy = false;
    let error = '';
    let loading = true;
    let alive = true;
    let quotas: Record<string, { groups?: any[]; error?: string }> = {};

    async function loadAccounts() {
        try {
            const state = await AccountManager.list();
            if (!alive) return;
            accounts = state.accounts;
            activeAccountId = state.activeAccountId;
        } catch { error = 'Could not load accounts. Import a valid backup to restore settings.'; }
    }
    async function loadQuota(account: AccountSummary) {
        try {
            if (!account.email) await AuthManager.fetchUserProfile(account.id).catch(() => {});
            const [result] = await Promise.all([
                AntigravityManager.fetchUserQuotaSummary(account.id),
                AntigravityManager.loadAccountData(account.id).catch(() => undefined),
            ]);
            if (alive) quotas = { ...quotas, [account.id]: { groups: result.groups || [] } };
        } catch {
            if (alive) quotas = { ...quotas, [account.id]: { error: 'Could not load usage. Try Reload usage or add this account again to sign in.' } };
        }
    }
    async function refresh() {
        loading = true;
        await loadAccounts();
        await Promise.all(accounts.map(loadQuota));
        if (alive) loading = false;
    }
    async function addAccount() {
        busy = true; error = '';
        try { await AuthManager.login(); await refresh(); }
        catch (e) { error = e instanceof Error ? e.message : 'Could not add account.'; }
        finally { busy = false; }
    }
    async function activate(id: string) {
        busy = true; error = '';
        try { await AccountManager.activate(id); }
        catch { error = 'Could not switch accounts.'; }
        finally { busy = false; }
    }
    async function remove(account: AccountSummary) {
        if (!await confirm('Remove this saved account from the plugin?')) return;
        busy = true; error = '';
        try { await AccountManager.remove(account.id); }
        catch { error = 'Could not remove account.'; }
        finally { busy = false; }
    }
    const changed = () => { error = ''; void loadAccounts(); };
    const restored = () => { void refresh(); };
    onMount(() => {
        eventEmitter.on(AppEvent.ACCOUNTS_CHANGED, changed);
        eventEmitter.on(AppEvent.BACKUP_RESTORE, restored);
        void refresh();
    });
    onDestroy(() => {
        alive = false;
        eventEmitter.off(AppEvent.ACCOUNTS_CHANGED, changed);
        eventEmitter.off(AppEvent.BACKUP_RESTORE, restored);
    });
</script>

<div class="max-w-3xl mx-auto p-4 sm:p-6 space-y-5">
    <div class="flex items-center justify-between gap-3 flex-wrap">
        <div class="flex items-center gap-3">
            <button class="text-zinc-400 hover:text-white p-2" aria-label="Back to Settings" on:click={() => dispatch('back')}>←</button>
            <h3 class="text-lg font-semibold text-zinc-100">Accounts</h3>
        </div>
        <div class="flex gap-2">
            <button class="px-3 py-2 rounded-lg bg-zinc-800 text-sm text-zinc-300 disabled:opacity-50" disabled={busy || loading} on:click={refresh}>Reload usage</button>
            <button class="px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm text-white disabled:opacity-50" disabled={busy} on:click={addAccount}>{busy ? 'Please wait…' : 'Add account'}</button>
        </div>
    </div>
    <p class="text-sm text-zinc-400">Choose the account for new requests. Model settings are shared across accounts.</p>
    {#if error}<p role="alert" class="p-3 rounded-lg bg-red-500/10 text-sm text-red-400">{error}</p>{/if}
    {#if !accounts.length}
        <p class="p-5 border border-zinc-800 rounded-xl text-sm text-zinc-400">No accounts added. Add an account or import your previous settings backup.</p>
    {:else}
        {#each accounts as account (account.id)}
            <section aria-label={account.email || account.name} class="rounded-xl border bg-[#252528] p-4 space-y-3 {activeAccountId === account.id ? 'border-blue-500/60' : 'border-zinc-800'}">
                <div class="flex items-start justify-between gap-3 flex-wrap">
                    <div class="min-w-0 space-y-1">
                        <div class="flex items-center gap-2"><h4 class="font-medium text-zinc-100 break-all">{account.email || account.name || 'Google account'}</h4>
                            {#if activeAccountId === account.id}<span class="text-xs text-blue-300 bg-blue-500/10 rounded px-2 py-0.5">Active</span>{/if}
                        </div>
                        <p class="text-xs text-zinc-400">{account.serviceTier || 'Tier not loaded'}</p>
                    </div>
                    <div class="flex gap-2 text-sm">
                        <button class="rounded-lg px-3 py-1.5 bg-blue-600 text-white disabled:opacity-40" disabled={busy || activeAccountId === account.id} on:click={() => activate(account.id)}>Use account</button>
                        <button class="rounded-lg px-2 py-1.5 text-zinc-300 hover:bg-zinc-700" disabled={busy} on:click={() => dispatch('quota', account.id)}>Usage & Quota</button>
                        <button class="rounded-lg px-2 py-1.5 text-red-400 hover:bg-red-500/10" disabled={busy} on:click={() => remove(account)}>Remove</button>
                    </div>
                </div>
                {#if quotas[account.id]?.error}
                    <p class="text-xs text-red-400">{quotas[account.id].error}</p>
                {:else if quotas[account.id]?.groups}
                    {#each quotas[account.id].groups || [] as group}
                        <div class="text-xs space-y-1.5">
                            <p class="text-zinc-300">{group.displayName}</p>
                            <div class="flex flex-wrap gap-x-5 gap-y-1 text-zinc-400">
                                {#each group.buckets || [] as bucket}
                                    <span>{bucket.displayName || bucket.window}: {Math.round(Math.max(0, Math.min(1, bucket.remainingFraction ?? 0)) * 100)}% remaining</span>
                                {/each}
                            </div>
                        </div>
                    {/each}
                    {#if !quotas[account.id].groups?.length}<p class="text-xs text-zinc-500">No quota data available.</p>{/if}
                {:else}<p class="text-xs text-zinc-500">Loading usage…</p>{/if}
            </section>
        {/each}
    {/if}
</div>

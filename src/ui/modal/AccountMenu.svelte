<script lang="ts">
    import { createEventDispatcher, onMount } from 'svelte';
    import { AccountManager } from '../../accounts';
    import { accountMonitor } from '../../accounts/monitor';
    import { limitingFraction, quotaGroupLabel, quotaWindowLabel, remainingLabel, resetLabel, updatedLabel, type QuotaGroup } from '../../accounts/usage';
    import AccountAvatar from './AccountAvatar.svelte';
    import { formatAccountTier } from '../../accounts/tiers';
    import { accountRouter, type AccountHold } from '../../accounts/router';
    import type { RoutingMode } from '../../accounts/routing-settings';

    const dispatch = createEventDispatcher();
    let opened = false;
    let switchingId = '';
    let routingBusy = false;
    let error = '';
    let now = Date.now();
    let trigger: HTMLButtonElement;
    $: accounts = $accountMonitor.accounts;
    $: active = accounts.find(account => account.id === $accountMonitor.activeAccountId);
    $: current = active ? $accountMonitor.statuses[active.id] : undefined;
    $: refreshing = Object.values($accountMonitor.statuses).some(status => status.loading);
    $: automatic = $accountMonitor.routing.mode !== 'manual';
    $: lastUsed = accounts.find(account => account.id === $accountRouter.lastUsed?.accountId);
    $: health = Object.fromEntries(accounts.map(account => [account.id,
        accountHealth(account.id, $accountRouter.holds, $accountMonitor.statuses[account.id]?.authRequired, now)]));
    // Share columns across accounts without assuming the server always returns two groups.
    $: columns = [...new Set(accounts.flatMap(account => ($accountMonitor.statuses[account.id]?.quota || []).map(group => group.displayName)))];
    export function close() { opened = false; }
    function escape(event: KeyboardEvent) {
        if (event.key !== 'Escape' || !opened) return;
        event.stopPropagation(); opened = false; trigger?.focus();
    }
    function toggle() { opened = !opened; error = ''; if (opened) void accountMonitor.refresh(); }
    async function activate(id: string) {
        if (switchingId || (id === active?.id && $accountMonitor.routing.mode !== 'fallback')) return;
        switchingId = id; error = '';
        try { await AccountManager.activate(id); await accountMonitor.refresh(); }
        catch { error = 'Could not switch accounts. Try again.'; }
        finally { switchingId = ''; }
    }
    function add() { opened = false; dispatch('login'); }
    async function setMode(mode: RoutingMode) {
        routingBusy = true; error = '';
        try { await AccountManager.setRoutingMode(mode); await accountMonitor.refresh(); }
        catch { error = 'Could not save account usage settings.'; }
        finally { routingBusy = false; }
    }
    function modeChanged(event: Event) { void setMode((event.currentTarget as HTMLSelectElement).value as RoutingMode); }
    async function setIncluded(id: string, included: boolean) {
        routingBusy = true; error = '';
        try { await AccountManager.setRoutingIncluded(id, included); await accountMonitor.refresh(); }
        catch { error = 'Could not update enabled accounts.'; }
        finally { routingBusy = false; }
    }
    function accountHealth(id: string, allHolds: AccountHold[], authRequired: boolean | undefined, at: number): string {
        const holds = allHolds.filter(hold => hold.accountId === id && hold.until > at);
        if (authRequired || holds.some(hold => hold.reason === 'auth')) return 'Sign in again to use this account.';
        return holds.length ? 'Some models are temporarily paused after an error. Other available models can still be used.' : '';
    }
    function groupTitle(group: QuotaGroup): string {
        const fraction = limitingFraction(group);
        const bucket = group.buckets.find(item => item.remainingFraction === fraction);
        const reset = bucket ? resetLabel(bucket.resetTime, now) : '';
        return `${quotaGroupLabel(group)} · ${remainingLabel(fraction)} left${bucket ? ` · ${quotaWindowLabel(bucket)}` : ''}${reset ? ` · resets in ${reset}` : ''}`;
    }
    onMount(() => {
        const timer = setInterval(() => now = Date.now(), 15_000);
        return () => clearInterval(timer);
    });
</script>

<div class="account-control">
    <button bind:this={trigger} class="profile-trigger" aria-label="Switch Google account" aria-haspopup="dialog" aria-expanded={opened}
        on:keydown={escape} on:click|stopPropagation={toggle}>
        <AccountAvatar name={active?.name} email={active?.email} picture={active?.picture} />
        <span class="trigger-copy"><span class="trigger-name">{active?.name || active?.email || (accounts.length ? 'Choose account' : 'Sign in')}</span><span class="trigger-tier">{active ? formatAccountTier(active) : 'Antigravity'}</span></span>
        <svg class="chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="m6 9 6 6 6-6" /></svg>
    </button>
    {#if opened}
        <!-- svelte-ignore a11y-click-events-have-key-events -->
        <!-- svelte-ignore a11y-no-static-element-interactions a11y-no-noninteractive-element-interactions -->
        <div class="account-popover" role="dialog" aria-label="Google accounts" tabindex="-1" on:click|stopPropagation on:keydown={escape}>
            <div class="usage-heading">
                <strong>Usage{#if active}<span class="usage-name"> · {active.name || active.email}</span>{/if}</strong>
                {#if accounts.length}<div class="refresh-status" class:stale={!!current?.quotaError}>
                    <span title={current?.quotaError ? 'Showing the last successful update.' : undefined}>{current?.quotaError ? 'Refresh failed' : active ? updatedLabel(current?.quotaUpdatedAt, now) : 'All accounts'}</span>
                    <button class="icon-button" aria-label="Refresh accounts" title="Refresh usage and models" disabled={refreshing} on:click={() => accountMonitor.refresh(true)}>
                        <svg class:spinning={refreshing} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 7a7 7 0 0 1 11-1l3 6M4 12l3 6a7 7 0 0 0 11-1"/></svg>
                    </button>
                </div>{/if}
            </div>
            {#if error || $accountMonitor.error}<p class="menu-error" role="alert">{error || $accountMonitor.error}</p>{/if}
            {#if active}
                <div class="current-usage" class:cached={!!current?.quotaError} aria-busy={!!current?.loading}>
                    {#if current?.quota?.length}
                        {#each current.quota as group}
                            <div class="quota-group"><span class="group-name" title={group.description}>{quotaGroupLabel(group)}</span>
                                {#each group.buckets as bucket}
                                    <div class="quota-line"><span>{quotaWindowLabel(bucket)}{#if resetLabel(bucket.resetTime, now)}<span class="reset-time"> · {resetLabel(bucket.resetTime, now)}</span>{/if}</span><span class="remaining">{remainingLabel(bucket.remainingFraction)} <span>left</span></span></div>
                                    <div class="quota-track" role="meter" aria-label={`${quotaGroupLabel(group)} ${quotaWindowLabel(bucket)} remaining`} aria-valuemin="0" aria-valuemax="100" aria-valuenow={bucket.remainingFraction === null ? undefined : Math.round(bucket.remainingFraction * 100)}><span class:low={(bucket.remainingFraction ?? 1) <= 0.2} style:width={`${(bucket.remainingFraction ?? 0) * 100}%`}></span></div>
                                {/each}
                                {#if !group.buckets.length}<span class="muted-note">No limits reported.</span>{/if}
                            </div>
                        {/each}
                    {:else if current?.loading && !current.quota}
                        <div class="loading-usage" aria-label="Loading usage">{#each [1,2,3,4] as _}<span></span>{/each}</div>
                    {:else}<p class="muted-note">{current?.quotaError || 'No usage limits reported.'}</p>{/if}
                    {#if current?.quota?.length && current?.quotaError}<p class="muted-note">{updatedLabel(current.quotaUpdatedAt, now)} · retry with ↻</p>{/if}
                </div>
            {:else if accounts.length}<p class="choose-note">Choose an account to see its usage.</p>{/if}
            {#if accounts.length}
                <div class="routing-controls">
                    <div class="routing-mode"><label for="account-routing-mode">Account usage</label><select id="account-routing-mode" aria-label="Account usage" value={$accountMonitor.routing.mode} disabled={routingBusy || !!switchingId} on:change={modeChanged}>
                        <option value="manual">Manual</option><option value="fallback">Fallback</option><option value="round-robin">Round-robin</option>
                    </select></div>
                    {#if automatic}<p class="routing-hint">{$accountMonitor.routing.mode === 'fallback' ? 'Keep using a successful account until it fails.' : 'Rotate requests between checked accounts.'}</p>
                        {#if lastUsed}<p class="last-used" aria-live="polite">Last used: <span>{lastUsed.name || lastUsed.email}</span></p>{/if}
                    {/if}
                </div>
                <div class="account-list" style={`--quota-columns:${Math.max(1, columns.length)}`}>
                    <div class="account-list-inner">
                        <div class="list-heading account-grid"><span>Accounts</span>
                            {#each columns as column}<span class="column-label" title={`${column} · remaining`}>{quotaGroupLabel({displayName:column,description:'',buckets:[]})}</span>{/each}
                            {#if !columns.length}<span class="column-label">Remaining</span>{/if}<span></span>
                        </div>
                        {#each accounts as account (account.id)}
                            {@const status = $accountMonitor.statuses[account.id]}
                            <div class="account-row account-grid" class:selected={account.id === active?.id}>
                                {#if automatic}<label class="routing-include" title="Include this account in automatic requests"><input type="checkbox" aria-label={`Include ${account.email || account.name} in automatic routing`} checked={!$accountMonitor.routing.excludedAccountIds.includes(account.id)} disabled={routingBusy || !!switchingId} on:change={(event) => setIncluded(account.id, event.currentTarget.checked)} /></label>{/if}
                                <button class="choose-account" aria-label={`${$accountMonitor.routing.mode === 'round-robin' ? 'View' : 'Use'} ${account.email || account.name}`} title={$accountMonitor.routing.mode === 'fallback' ? 'Prefer this account for future requests when available' : undefined} aria-pressed={account.id === active?.id} disabled={!!switchingId || routingBusy} on:click={() => activate(account.id)}>
                                    <span class="row-profile"><span class="selected-mark">{#if switchingId === account.id}<span class="switch-spinner"></span>{:else if account.id === active?.id && !automatic}✓{/if}</span>
                                        <AccountAvatar name={account.name} email={account.email} picture={account.picture} />
                                        <span class="row-identity"><span class="row-name-line"><span class="row-name" title={account.name || account.email}>{account.name || account.email || 'Google account'}</span><span class="row-tier" title={formatAccountTier(account)}>{formatAccountTier(account).replace(/^Google AI (Pro|Plus|Ultra)$/, '$1')}</span>{#if health[account.id]}<span class="routing-health" title={health[account.id]} aria-label={health[account.id]}>!</span>{/if}</span><span class="row-email" title={account.email}>{account.email}</span></span>
                                    </span>
                                    {#each columns as column}
                                        {@const group = status?.quota?.find(item => item.displayName === column)}
                                        <span class="quota-cell" class:cached={!!status?.quotaError} aria-label={group ? groupTitle(group) : `${column}: ${status?.quotaError ? 'refresh failed' : 'not reported'}`} title={group ? `${groupTitle(group)}${status?.quotaError ? ' · refresh failed, showing last update' : ''}` : status?.quotaError || 'Not reported for this account'}>
                                            {#if group}<span class="mini-track"><span class:low={(limitingFraction(group) ?? 1) <= 0.2} style:width={`${(limitingFraction(group) ?? 0) * 100}%`}></span></span><span>{remainingLabel(limitingFraction(group))}</span>
                                            {:else}<span class="dash">—</span>{/if}
                                        </span>
                                    {/each}
                                    {#if !columns.length}<span class="row-status">{status?.loading ? '…' : status?.quotaError ? 'Retry ↻' : '—'}</span>{/if}
                                </button>
                                <button class="remove-account icon-button" aria-label={`Remove ${account.email || account.name}`} title="Remove account" disabled={!!switchingId || routingBusy} on:click={() => dispatch('remove', account.id)}>
                                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7m4-7v7"/></svg>
                                </button>
                            </div>
                        {/each}
                    </div>
                </div>
            {:else}<p class="empty-note">Your Google accounts and usage, in one place.<br />You can also import a settings backup.</p>{/if}
            <div class="menu-footer"><button class="add-account" disabled={!!switchingId || routingBusy} on:click={add}><span class="plus">＋</span>{accounts.length ? 'Add account' : 'Add Google account'}</button></div>
        </div>
    {/if}
</div>

<style>
    .routing-controls{padding:10px 16px;border-top:1px solid #ffffff0a}.routing-mode{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:11px;color:#b6b6c1}.routing-mode select{font:inherit;color:#d5d5df;background:#ffffff05;border:1px solid #ffffff12;border-radius:5px;padding:4px 7px;max-width:145px}.routing-mode select option{background:#232326}.routing-hint,.last-used{font-size:10px;color:#8e8e9b;margin:6px 0 0;line-height:1.5}.last-used>span{color:#b8bfce}.account-row{position:relative}.routing-include{position:absolute;z-index:1;left:3px;top:50%;transform:translateY(-50%);width:23px;height:36px;display:flex;align-items:center;justify-content:center;cursor:pointer}.routing-include input{width:13px;height:13px;margin:0;accent-color:#91a6d4;cursor:pointer}.routing-health{color:#d1ac8c;font-size:10px;flex-shrink:0}
    .account-control{position:relative;font-size:12px;color:#e4e4e7}
    button{font:inherit;cursor:pointer}button:disabled{cursor:default;opacity:.5}button:focus-visible{outline:2px solid #819ddb;outline-offset:2px}
    .profile-trigger{display:flex;align-items:center;gap:9px;padding:5px 9px 5px 5px;border-radius:9px;text-align:left;max-width:220px;transition:background .15s}.profile-trigger:hover,.profile-trigger[aria-expanded=true]{background:#ffffff08}
    .trigger-copy{display:flex;flex-direction:column;gap:1px;min-width:0}.trigger-name{font-size:12px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.trigger-tier{font-size:10px;color:#93939d}.chevron{margin-left:8px;color:#85858e;flex-shrink:0}
    .account-popover{position:absolute;z-index:80;right:0;top:calc(100% + 10px);width:420px;max-width:calc(100vw - 40px);max-height:calc(90dvh - 110px);overflow-y:auto;background:#232326;border:1px solid #ffffff12;border-radius:13px;box-shadow:0 18px 50px #0008,0 2px 8px #0005;scrollbar-width:thin;scrollbar-color:#45454d transparent}
    .usage-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:13px 16px 10px}.usage-heading>strong{font-size:12px;font-weight:500;min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.usage-name{color:#aaaab5;font-weight:400}.refresh-status{display:flex;align-items:center;gap:4px;font-size:10px;color:#858590;white-space:nowrap}.refresh-status.stale{color:#c9a58c}.icon-button{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:5px;color:#90909a;flex-shrink:0}.icon-button:hover{color:#ededf0;background:#ffffff0a}
    .current-usage{padding:0 16px 16px}.cached{opacity:.6}.quota-group+.quota-group{margin-top:14px}.group-name{font-size:11px;font-weight:500;color:#d5d5dc;display:block;margin-bottom:6px}.quota-line{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:11px;color:#b1b1bc;margin:6px 0 5px}.reset-time{color:#81818d}.remaining{color:#d3d3da;font-variant-numeric:tabular-nums;white-space:nowrap}.remaining>span{color:#81818c}.quota-track{height:4px;background:#ffffff0b;border-radius:4px;overflow:hidden}.quota-track>span{display:block;height:100%;border-radius:4px;background:#659c89;transition:width .2s}.quota-track>span.low,.mini-track>span.low{background:#c18e65}
    .account-list{padding:10px 6px 6px;border-top:1px solid #ffffff0a;overflow-x:auto;scrollbar-width:thin}.account-list-inner{min-width:calc(158px + var(--quota-columns)*72px + 28px)}.account-grid{display:grid;grid-template-columns:minmax(0,1fr) repeat(var(--quota-columns),72px) 28px;align-items:center}.list-heading{font-size:10px;color:#9898a2;padding:0 4px 6px 10px}.column-label{text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:9px}.account-row{border-radius:7px;margin:2px 0;padding:0 4px;min-width:0}.account-row:hover{background:#ffffff04}.account-row.selected{background:#ffffff07}
    .choose-account{display:grid;grid-column:1 / -2;grid-template-columns:minmax(0,1fr) repeat(var(--quota-columns),72px);align-items:center;text-align:left;min-width:0;border-radius:7px;padding:9px 0 9px 5px}.row-profile{display:flex;align-items:center;gap:7px;min-width:0;padding-right:8px}.selected-mark{color:#aeb8cc;width:11px;font-size:11px;flex-shrink:0}.row-identity{display:flex;flex-direction:column;min-width:0;gap:2px;flex:1}.row-name-line{display:flex;align-items:center;gap:5px;min-width:0}.row-name{min-width:0;font-size:11px;font-weight:500;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.row-email{font-size:10px;color:#9a9aa5;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.row-tier{flex-shrink:0;max-width:60%;font-size:9px;line-height:14px;padding:0 4px;color:#b1b7c7;background:#a2afce0c;border:1px solid #a2afce18;border-radius:4px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
    .quota-cell{display:flex;align-items:center;justify-content:center;gap:5px;color:#babac3;font-size:10px;font-variant-numeric:tabular-nums}.quota-cell>span:last-child{width:29px;text-align:right}.quota-cell .dash{width:auto!important;color:#777782}.mini-track{display:block;width:26px;height:3px;border-radius:4px;background:#ffffff0b;overflow:hidden}.mini-track>span{display:block;height:100%;background:#659c89;border-radius:4px}.row-status{color:#8a8a95;font-size:10px;text-align:center}.remove-account{opacity:0}.account-row:hover .remove-account,.remove-account:focus-visible{opacity:1}
    .menu-footer{padding:9px 14px;border-top:1px solid #ffffff0a}.add-account{display:flex;align-items:center;gap:8px;padding:4px 0;color:#d5d5df;font-size:11px;min-height:28px}.plus{font-size:18px;font-weight:300;color:#8e8e9b}.muted-note,.empty-note,.choose-note{font-size:11px;color:#90909b;line-height:1.6}.empty-note{padding:0 16px 16px}.choose-note{padding:0 16px 12px}.menu-error{font-size:11px;color:#d8a38d;padding:0 16px 12px}.loading-usage{display:grid;gap:12px;padding:4px 0}.loading-usage>span{height:6px;border-radius:4px;background:#ffffff0a;animation:pulse 1.5s ease-in-out infinite}.spinning,.switch-spinner{animation:spin 1s linear infinite}.switch-spinner{display:block;width:10px;height:10px;border:1.5px solid #ffffff20;border-top-color:#aeb8cc;border-radius:50%}@keyframes spin{to{transform:rotate(360deg)}}@keyframes pulse{50%{opacity:.3}}
    @media(max-width:600px){.trigger-copy{display:none}.profile-trigger{padding-right:2px;gap:3px}.chevron{margin-left:0}.account-popover{position:fixed;left:12px;right:12px;top:130px;width:auto;max-width:none;max-height:calc(100dvh - 148px)}.usage-heading{padding-left:14px;padding-right:10px}.current-usage{padding-left:14px;padding-right:14px}.refresh-status{font-size:9px}.remove-account{opacity:.7}.icon-button{width:32px;height:32px}.account-grid{grid-template-columns:minmax(0,1fr) repeat(var(--quota-columns),60px) 32px}.choose-account{grid-template-columns:minmax(0,1fr) repeat(var(--quota-columns),60px)}.account-list-inner{min-width:calc(130px + var(--quota-columns)*60px + 32px)}.row-profile{gap:5px}.row-email{font-size:9px}.quota-cell{gap:3px}.mini-track{width:22px}}
    @media(prefers-reduced-motion:reduce){.spinning,.switch-spinner,.loading-usage>span{animation:none}.quota-track>span{transition:none}}
</style>

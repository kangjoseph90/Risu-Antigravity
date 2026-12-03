<script lang="ts">
    import { createEventDispatcher, onMount } from 'svelte';
    import { AccountManager } from '../../accounts';
    import { accountMonitor } from '../../accounts/monitor';
    import { limitingFraction, quotaGroupLabel, quotaWindowLabel, remainingLabel, resetLabel, updatedLabel } from '../../accounts/usage';
    import AccountAvatar from './AccountAvatar.svelte';
    import { formatAccountTier } from '../../accounts/tiers';

    const dispatch = createEventDispatcher();
    let opened = false;
    let busy = false;
    let error = '';
    let now = Date.now();
    $: accounts = $accountMonitor.accounts;
    $: active = accounts.find(account => account.id === $accountMonitor.activeAccountId);
    $: current = active ? $accountMonitor.statuses[active.id] : undefined;
    $: refreshing = Object.values($accountMonitor.statuses).some(status => status.loading);
    export function close() { opened = false; }
    function toggle() { opened = !opened; error = ''; if (opened) void accountMonitor.refresh(); }
    async function activate(id: string) {
        busy = true; error = '';
        try { await AccountManager.activate(id); void accountMonitor.refresh(); }
        catch { error = 'Could not switch accounts. Try again.'; }
        finally { busy = false; }
    }
    function add() { opened = false; dispatch('login'); }
    onMount(() => {
        const timer = setInterval(() => now = Date.now(), 15_000);
        return () => clearInterval(timer);
    });
</script>

<div class="account-control">
    <button class="profile-trigger" aria-label="Switch Google account" aria-haspopup="dialog" aria-expanded={opened}
        on:keydown={(event) => { if (event.key === 'Escape' && opened) { event.stopPropagation(); opened = false; } }}
        on:click|stopPropagation={toggle}>
        <AccountAvatar name={active?.name} email={active?.email} picture={active?.picture} />
        <span class="trigger-copy"><span class="trigger-name">{active?.name || active?.email || 'Google account'}</span><span class="trigger-tier">{active ? formatAccountTier(active) : 'Sign in to Antigravity'}</span></span>
        <svg class="chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="m6 9 6 6 6-6" /></svg>
    </button>
    {#if opened}
        <!-- svelte-ignore a11y-click-events-have-key-events -->
        <!-- svelte-ignore a11y-no-static-element-interactions a11y-no-noninteractive-element-interactions -->
        <div class="account-popover" role="dialog" aria-label="Google accounts" tabindex="-1" on:click|stopPropagation
            on:keydown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); opened = false; } }}>
            <div class="identity">
                <AccountAvatar name={active?.name} email={active?.email} picture={active?.picture} large />
                <div class="identity-copy"><strong>{active?.name || 'Choose an account'}</strong><span>{active?.email || 'Your Google accounts, in one place'}</span></div>
                {#if active}<span class="tier-badge">{formatAccountTier(active)}</span>{/if}
            </div>
            {#if error || $accountMonitor.error}<p class="menu-error" role="alert">{error || $accountMonitor.error}</p>{/if}
            {#if active}
                <div class="current-usage">
                    <div class="usage-heading"><span>Usage</span><div class="refresh-status"><span>{updatedLabel(current?.quotaUpdatedAt, now)}</span>
                        <button class="icon-button" aria-label="Refresh accounts" title="Refresh usage and models" disabled={refreshing} on:click={() => accountMonitor.refresh(true)}>
                            <svg class:spinning={refreshing} width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 7a7 7 0 0 1 11-1l3 6M4 12l3 6a7 7 0 0 0 11-1"/></svg>
                        </button></div>
                    </div>
                    {#if current?.quota?.length}
                        {#each current.quota as group}
                            <div class="quota-group"><span class="group-name">{quotaGroupLabel(group)}</span>
                                {#each group.buckets as bucket}
                                    <div class="quota-line"><span>{quotaWindowLabel(bucket)}{#if resetLabel(bucket.resetTime, now)}<span class="reset-time"> · {resetLabel(bucket.resetTime, now)}</span>{/if}</span><span class="remaining">{remainingLabel(bucket.remainingFraction)} <span>left</span></span></div>
                                    <div class="quota-track" role="meter" aria-label={`${quotaGroupLabel(group)} ${quotaWindowLabel(bucket)} remaining`} aria-valuemin="0" aria-valuemax="100" aria-valuenow={bucket.remainingFraction === null ? undefined : Math.round(bucket.remainingFraction * 100)}><span class:low={(bucket.remainingFraction ?? 1) <= 0.2} style:width={`${(bucket.remainingFraction ?? 0) * 100}%`}></span></div>
                                {/each}
                            </div>
                        {/each}
                    {:else}<p class="muted-note">{current?.loading ? 'Loading usage…' : current?.quotaError || 'No usage limits reported.'}</p>{/if}
                    {#if current?.quota?.length && current?.quotaError}<p class="muted-note">Refresh failed · showing last update</p>{/if}
                </div>
            {/if}
            <div class="account-list">
                <div class="list-heading"><span>Accounts</span><span>Remaining</span></div>
                {#each accounts as account (account.id)}
                    {@const status = $accountMonitor.statuses[account.id]}
                    <div class="account-row" class:selected={account.id === active?.id}>
                        <button class="choose-account" aria-label={`Use ${account.email || account.name}`} aria-pressed={account.id === active?.id} disabled={busy}
                            on:click={() => activate(account.id)}>
                            <span class="selected-mark">{account.id === active?.id ? '✓' : ''}</span>
                            <AccountAvatar name={account.name} email={account.email} picture={account.picture} />
                            <span class="row-identity"><span class="row-name">{account.name || account.email || 'Google account'}</span><span class="row-email">{account.email}</span><span class="row-tier">{formatAccountTier(account)}</span></span>
                            <span class="mini-quotas">
                                {#each status?.quota || [] as group}
                                    <span class="mini-quota" title={`${quotaGroupLabel(group)} · lowest remaining across its limits`}><span class="mini-label">{quotaGroupLabel(group)}</span><span class="mini-track"><span style:width={`${(limitingFraction(group) ?? 0) * 100}%`}></span></span><span>{remainingLabel(limitingFraction(group))}</span></span>
                                {/each}
                                {#if !status?.quota?.length}<span class="row-status">{status?.loading ? 'Updating…' : status?.quotaError ? 'Unavailable' : '—'}</span>{/if}
                            </span>
                        </button>
                        <button class="remove-account icon-button" aria-label={`Remove ${account.email || account.name}`} title="Remove account" disabled={busy} on:click={() => dispatch('remove', account.id)}>
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7m4-7v7"/></svg>
                        </button>
                    </div>
                {/each}
                {#if !accounts.length}<p class="empty-note">Add a Google account, or import your settings backup.</p>{/if}
            </div>
            <div class="menu-footer"><button class="add-account" disabled={busy} on:click={add}><span class="plus">＋</span>Add account</button>
                {#if active}<button class="details-link" on:click={() => { opened = false; dispatch('quota', active?.id); }}>Usage details <span>↗</span></button>{/if}
            </div>
        </div>
    {/if}
</div>

<style>
    .account-control{position:relative;font-size:12px;color:#e4e4e7}
    button{font:inherit;cursor:pointer}button:disabled{cursor:default;opacity:.5}button:focus-visible{outline:2px solid #819ddb;outline-offset:2px}
    .profile-trigger{display:flex;align-items:center;gap:9px;padding:5px 9px 5px 5px;border-radius:9px;text-align:left;max-width:220px;transition:background .15s}
    .profile-trigger:hover,.profile-trigger[aria-expanded=true]{background:#ffffff08}
    .trigger-copy{display:flex;flex-direction:column;gap:1px;min-width:0}.trigger-name{font-size:12px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.trigger-tier{font-size:10px;color:#93939d}.chevron{margin-left:8px;color:#85858e;flex-shrink:0}
    .account-popover{position:absolute;z-index:80;right:0;top:calc(100% + 10px);width:394px;max-width:calc(100vw - 40px);max-height:calc(90vh - 100px);overflow-y:auto;background:#232326;border:1px solid #ffffff12;border-radius:13px;box-shadow:0 18px 50px #0008,0 2px 8px #0005;scrollbar-width:thin;scrollbar-color:#45454d transparent}
    .identity{display:flex;align-items:center;gap:11px;padding:18px 16px 15px}.identity-copy{display:flex;flex-direction:column;gap:3px;min-width:0;flex:1}.identity-copy strong{font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.identity-copy>span{font-size:11px;color:#96969e;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.tier-badge{font-size:10px;color:#b8c4e2;background:#7b93cd13;border:1px solid #7b93cd20;border-radius:5px;padding:2px 6px;max-width:108px;text-align:center}
    .current-usage{padding:0 16px 16px}.usage-heading,.list-heading{display:flex;align-items:center;justify-content:space-between;color:#9898a2;font-size:10px}.usage-heading{margin-bottom:10px}.refresh-status{display:flex;align-items:center;gap:5px;font-size:10px;color:#84848e}.icon-button{display:inline-flex;align-items:center;justify-content:center;width:23px;height:23px;border-radius:5px;color:#90909a;flex-shrink:0}.icon-button:hover{color:#ededf0;background:#ffffff0a}
    .quota-group+.quota-group{margin-top:12px}.group-name{font-size:11px;font-weight:500;color:#d5d5dc;display:block;margin-bottom:6px}.quota-line{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:10px;color:#b1b1bc;margin:6px 0 4px}.reset-time{color:#777782}.remaining{color:#d3d3da;font-variant-numeric:tabular-nums}.remaining>span{color:#81818c}.quota-track{height:4px;background:#ffffff0b;border-radius:4px;overflow:hidden}.quota-track>span{display:block;height:100%;border-radius:4px;background:#659c89;transition:width .2s}.quota-track>span.low{background:#c18e65}
    .account-list{padding:11px 6px 6px;border-top:1px solid #ffffff0a}.list-heading{padding:0 12px 8px}.account-row{display:flex;align-items:center;border-radius:7px;margin:2px 0;min-width:0}.account-row:hover{background:#ffffff04}.account-row.selected{background:#ffffff07}.choose-account{display:flex;align-items:center;gap:8px;flex:1;min-width:0;text-align:left;padding:9px 4px 9px 5px;border-radius:7px}.selected-mark{color:#aeb8cc;width:12px;font-size:11px;flex-shrink:0}.row-identity{display:flex;flex-direction:column;min-width:0;gap:2px;flex:1}.row-name{font-size:11px;font-weight:500;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.row-email{font-size:10px;color:#9a9aa5;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.row-tier{font-size:9px;color:#797985}.mini-quotas{display:flex;flex-direction:column;gap:5px;flex-shrink:0;max-width:125px}.mini-quota{display:flex;align-items:center;gap:4px;color:#babac3;font-size:9px;font-variant-numeric:tabular-nums}.mini-quota>span:last-child{width:27px;text-align:right}.mini-label{color:#898995;max-width:51px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.mini-track{display:block;width:28px;height:3px;border-radius:4px;background:#ffffff0b;overflow:hidden}.mini-track>span{display:block;height:100%;background:#659c89;border-radius:4px}.row-status{color:#8a8a95;font-size:10px}.remove-account{margin-right:5px;opacity:0}.account-row:hover .remove-account,.remove-account:focus-visible{opacity:1}.menu-footer{padding:9px 12px;border-top:1px solid #ffffff0a;display:flex;align-items:center;justify-content:space-between}.add-account{display:flex;align-items:center;gap:7px;padding:5px 4px;color:#d5d5df;font-size:11px}.plus{font-size:17px;font-weight:300;color:#8e8e9b}.details-link{font-size:10px;color:#8e8e9b;padding:5px 4px}.details-link:hover{color:#dedee5}.details-link>span{margin-left:4px}.muted-note,.empty-note{font-size:11px;color:#90909b;line-height:1.6}.empty-note{padding:10px 12px 16px}.menu-error{font-size:11px;color:#d8a38d;padding:0 16px 12px}.spinning{animation:spin 1s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}
    @media(max-width:600px){.trigger-copy{display:none}.profile-trigger{padding-right:2px;gap:3px}.chevron{margin-left:0}.account-popover{right:-38px;max-width:calc(100vw - 24px);max-height:calc(100vh - 145px)}.remove-account{opacity:.65}}
</style>

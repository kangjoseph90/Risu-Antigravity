<script lang="ts">
    import { onMount, onDestroy } from "svelte";
    import { AuthManager } from "../auth";
    import { ModelManager } from "../model";
    import { RequestType, REQUEST_TYPES, type ConfiguredRequestType, type ModelParameters, type ReasoningLevel } from "../shared/types";
    import { BackupManager } from "../shared/backup";
    import { AccountManager } from "../accounts";
    import { eventEmitter, AppEvent } from "../shared/events";
    import AccountsView from "./modal/AccountsView.svelte";
    import { alert, confirm, prompt } from "./popup";

    import ModalHeader from "./modal/ModalHeader.svelte";
    import RequestTypeSidebar from "./modal/RequestTypeSidebar.svelte";
    import ModelSettings from "./modal/ModelSettings.svelte";
    import QuotaView from "./modal/QuotaView.svelte";

    export let onClose: () => void;

    let isLoggedIn = false;
    let userProfile: { name: string; picture: string; email: string } | null =
        null;
    let projectId = "";
    let serviceTier = "";
    let optOut = false;

    let activeTab: ConfiguredRequestType = RequestType.Chat;
    let activeView: "settings" | "quota" | "accounts" = "settings";
    let quotaAccountId = "";
    let quotaAccountLabel = "";
    let quotaBack: "settings" | "accounts" = "settings";
    let accountError = "";
    let statusVersion = 0;
    let alive = true;

    // Local state for the current tab's config to bind to inputs
    let currentModelId = "";
    let currentReasoningLevel: ReasoningLevel | undefined;
    let currentParams: ModelParameters = {};
    let modalHeader: ModalHeader;

    const accountsChanged = () => { void checkLoginStatus(); };
    onMount(() => {
        loadModelConfig(activeTab);
        eventEmitter.on(AppEvent.ACCOUNTS_CHANGED, accountsChanged);
        void checkLoginStatus();
    });
    onDestroy(() => {
        alive = false;
        eventEmitter.off(AppEvent.ACCOUNTS_CHANGED, accountsChanged);
        saveCurrentConfig();
    });

    async function checkLoginStatus() {
        const version = ++statusVersion;
        try {
            const state = await AccountManager.list();
            if (!alive || version !== statusVersion) return;
            const account = state.accounts.find(item => item.id === state.activeAccountId);
            isLoggedIn = !!account;
            userProfile = account ? { name: account.name || account.email || 'Google account', email: account.email, picture: account.picture } : null;
            projectId = account?.projectId || '';
            serviceTier = account?.serviceTier || '';
            optOut = account?.optOut || false;
            accountError = '';
        } catch { accountError = 'Could not load accounts. Import a valid settings backup.'; }
    }

    async function handleLogin() {
        try {
            await AuthManager.login();
            await checkLoginStatus();
            activeView = "accounts";
        } catch (e) {
            await alert(e instanceof Error ? e.message : "Login failed.");
        }
    }

    async function handleLogout() {
        if (!await confirm("Remove the active account from the plugin?")) return;
        try { await AuthManager.logout(); await checkLoginStatus(); activeView = "accounts"; }
        catch { await alert("Could not remove the account."); }
    }

    async function handleQuota(event?: CustomEvent<string>) {
        try {
            const account = await AccountManager.require(event?.detail || undefined);
            quotaAccountId = account.id;
            quotaAccountLabel = account.email || account.name;
            quotaBack = activeView === "accounts" ? "accounts" : "settings";
            activeView = "quota";
        } catch { await alert("Select an account first."); }
    }

    function loadModelConfig(type: ConfiguredRequestType) {
        const config = ModelManager.getConfig(type);
        currentModelId = config.model_id;
        currentReasoningLevel = config.reasoning_level;
        currentParams = { ...config.parameters };
    }

    function saveCurrentConfig() {
        if (!currentModelId) return;
        ModelManager.setConfig(activeTab, {
            model_id: currentModelId,
            reasoning_level: currentReasoningLevel,
            parameters: { ...currentParams },
        });
    }

    function handleTabChange(event: CustomEvent<ConfiguredRequestType>) {
        const type = event.detail;
        saveCurrentConfig(); // Save previous tab
        activeTab = type;
        activeView = "settings";
        loadModelConfig(type);
    }

    // Backup Handlers
    async function handleQuickBackup() {
        if (await BackupManager.backup()) {
            await alert("Backup saved successfully!");
        } else {
            await alert("Backup failed.");
        }
    }

    async function handleQuickRestore() {
        if (
            await confirm(
                "Are you sure you want to restore? Current settings will be overwritten."
            )
        ) {
            if (await BackupManager.restore()) {
                loadModelConfig(activeTab);
                await alert("Restored successfully!");
                await checkLoginStatus();
            } else {
                await alert("Restore failed or no backup found.");
            }
        }
    }

    async function handleExport() {
        await BackupManager.exportBackupToFile();
    }

    async function handleImport(event: CustomEvent<File>) {
        const file = event.detail;
        if (file) {
            if (await BackupManager.importBackupFromFile(file)) {
                loadModelConfig(activeTab);
                await alert("Imported successfully!");
                await checkLoginStatus();
            } else {
                await alert("Import failed.");
            }
        }
    }
    async function handleImportText() {
        const json = await prompt("Paste the full contents of your exported backup JSON.");
        if (json === null) return;
        if (await BackupManager.importBackupFromText(json)) {
            loadModelConfig(activeTab);
            await alert("Imported successfully!");
            await checkLoginStatus();
        } else await alert("Import failed. Check the backup JSON.");
    }

</script>

<!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
<div
    class="fixed inset-0 bg-black/70 backdrop-blur-sm z-50 flex items-center justify-center p-0 sm:p-4 sm:p-6"
    on:click={onClose}
    on:keydown={(e) => e.key === "Escape" && onClose()}
    role="dialog"
    aria-modal="true"
    tabindex="-1"
>
    <!-- svelte-ignore a11y-click-events-have-key-events -->
    <!-- svelte-ignore a11y-no-static-element-interactions -->
    <div
        class="flex flex-col bg-[#1e1e20] w-full h-full sm:h-[90vh] sm:max-w-4xl sm:rounded-xl shadow-2xl border-0 sm:border border-zinc-800 overflow-hidden ring-0 sm:ring-1 ring-white/10 cursor-default"
        on:click|stopPropagation={() => modalHeader?.closeAllDropdowns()}
    >
        <ModalHeader
            bind:this={modalHeader}
            {isLoggedIn}
            {userProfile}
            {projectId}
            {serviceTier}
            {optOut}
            on:close={onClose}
            on:login={handleLogin}
            on:logout={handleLogout}
            on:quota={() => handleQuota()}
            on:accounts={() => activeView = "accounts"}
            on:quickBackup={handleQuickBackup}
            on:quickRestore={handleQuickRestore}
            on:export={handleExport}
            on:importFile={handleImport}
            on:importText={handleImportText}
        />

        {#if accountError}<p role="alert" class="p-3 text-sm text-red-400">{accountError}</p>{/if}
        <!-- Body -->
        <div class="flex flex-col md:flex-row flex-1 overflow-hidden">
            {#if activeView === "accounts"}
                <div class="flex-1 overflow-y-auto bg-[#1e1e20]">
                    <AccountsView on:back={() => activeView = "settings"} on:quota={handleQuota} />
                </div>
            {:else if activeView === "quota"}
                <!-- Quota View (full width, no sidebar) -->
                <div class="flex-1 overflow-y-auto bg-[#1e1e20]">
                    {#key quotaAccountId}<QuotaView accountId={quotaAccountId} accountLabel={quotaAccountLabel} on:back={() => activeView = quotaBack} />{/key}
                </div>
            {:else}
                <RequestTypeSidebar requestTypes={[...REQUEST_TYPES]} {activeTab} on:tabChange={handleTabChange} />

                <!-- Content -->
                <div class="flex-1 overflow-y-auto bg-[#1e1e20]">
                    <ModelSettings
                        bind:currentModelId
                        bind:currentParams
                        bind:currentReasoningLevel
                        on:saveConfig={saveCurrentConfig}
                    />
                </div>
            {/if}
        </div>
    </div>
</div>

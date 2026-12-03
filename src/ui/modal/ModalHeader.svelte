<script lang="ts">
    import { createEventDispatcher } from "svelte";
    import antigravityLogo from "../../assets/antigravity-logo.svg";

    import AccountMenu from './AccountMenu.svelte';
    let accountMenu: AccountMenu;

    const dispatch = createEventDispatcher();

    let showBackupDropdown = false;
    let showRestoreDropdown = false;
    let fileInput: HTMLInputElement;

    function handleFileChange(e: Event) {
        const target = e.target as HTMLInputElement;
        if (target.files && target.files.length > 0) {
            const file = target.files[0];
            dispatch("importFile", file);
        }
        target.value = ""; // Reset
    }

    export function closeAllDropdowns() {
        showBackupDropdown = false;
        showRestoreDropdown = false;
        accountMenu?.close();
    }
</script>

<!-- svelte-ignore a11y-click-events-have-key-events -->
<!-- svelte-ignore a11y-no-static-element-interactions -->
<div
    class="flex flex-col sm:flex-row items-start sm:items-center justify-between px-4 sm:px-6 py-3 bg-[#252528] border-b border-zinc-800 select-none shadow-2xl gap-4 sm:gap-0"
    on:click|stopPropagation={closeAllDropdowns}
>
    <div class="flex items-center gap-4">
        <div class="p-2 bg-blue-500/10 rounded-lg shrink-0">
            <img src={antigravityLogo} alt="" class="h-6 w-6" />
        </div>
        <div>
            <h2 class="text-lg font-bold text-zinc-100 tracking-tight">
                Risu Antigravity
            </h2>
        </div>
    </div>

    <div class="flex items-center gap-2 sm:gap-3 w-full sm:w-auto justify-end">
        <!-- Backup Menu -->
        <div class="relative">
            <button
                class="p-2 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-700/50 rounded-lg transition-all duration-200"
                on:click|stopPropagation={() => {
                    const wasOpen = showBackupDropdown;
                    closeAllDropdowns();
                    showBackupDropdown = !wasOpen;
                }}
                title="Backup"
            >
                <svg
                    xmlns="http://www.w3.org/2000/svg"
                    class="h-5 w-5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                >
                    <path
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        stroke-width="2"
                        d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12"
                    />
                </svg>
            </button>

            {#if showBackupDropdown}
                <div
                    class="absolute right-0 mt-2 w-56 bg-[#252528] rounded-xl shadow-xl border border-zinc-700/50 py-1.5 z-50 overflow-hidden animate-in fade-in zoom-in-95 duration-100"
                    on:click|stopPropagation
                >
                    <button
                        class="w-full text-left px-4 py-2.5 text-sm text-zinc-300 hover:bg-blue-600 hover:text-white transition-colors flex items-center gap-2"
                        on:click={() => {
                            dispatch("quickBackup");
                            showBackupDropdown = false;
                        }}
                    >
                        Backup to Browser
                    </button>
                    <button
                        class="w-full text-left px-4 py-2.5 text-sm text-zinc-300 hover:bg-blue-600 hover:text-white transition-colors flex items-center gap-2"
                        on:click={() => {
                            dispatch("export");
                            showBackupDropdown = false;
                        }}
                    >
                        Export to File
                    </button>
                </div>
            {/if}
        </div>

        <!-- Restore Menu -->
        <div class="relative">
            <button
                class="p-2 text-zinc-400 hover:text-zinc-100 hover:bg-zinc-700/50 rounded-lg transition-all duration-200"
                on:click|stopPropagation={() => {
                    const wasOpen = showRestoreDropdown;
                    closeAllDropdowns();
                    showRestoreDropdown = !wasOpen;
                }}
                title="Restore"
            >
                <svg
                    xmlns="http://www.w3.org/2000/svg"
                    class="h-5 w-5"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                >
                    <path
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        stroke-width="2"
                        d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"
                    />
                </svg>
            </button>

            {#if showRestoreDropdown}
                <div
                    class="absolute right-0 mt-2 w-56 bg-[#252528] rounded-xl shadow-xl border border-zinc-700/50 py-1.5 z-50 overflow-hidden animate-in fade-in zoom-in-95 duration-100"
                    on:click|stopPropagation
                >
                    <button
                        class="w-full text-left px-4 py-2.5 text-sm text-zinc-300 hover:bg-blue-600 hover:text-white transition-colors flex items-center gap-2"
                        on:click={() => {
                            dispatch("quickRestore");
                            showRestoreDropdown = false;
                        }}
                    >
                        Restore from Browser
                    </button>
                    <button
                        class="w-full text-left px-4 py-2.5 text-sm text-zinc-300 hover:bg-blue-600 hover:text-white transition-colors flex items-center gap-2"
                        on:click={() => {
                            fileInput.click();
                            showRestoreDropdown = false;
                        }}
                    >
                        Import from File
                    </button>
                    <button
                        class="w-full text-left px-4 py-2.5 text-sm text-zinc-300 hover:bg-blue-600 hover:text-white transition-colors flex items-center gap-2"
                        on:click={() => { dispatch("importText"); showRestoreDropdown = false; }}
                    >Paste Backup JSON</button>
                </div>
            {/if}
            <input
                type="file"
                class="hidden"
                bind:this={fileInput}
                on:change={handleFileChange}
                accept=".json"
            />
        </div>

        <div class="h-6 w-px bg-zinc-700/50 mx-1"></div>

        <AccountMenu bind:this={accountMenu} on:login={() => dispatch('login')} on:remove={(event) => dispatch('remove', event.detail)} on:quota={(event) => dispatch('quota', event.detail)} />

        <button
            class="p-2 text-zinc-400 hover:text-white hover:bg-zinc-700/50 rounded-lg transition-all duration-200 ml-1"
            on:click={() => dispatch("close")}
        >
            <svg
                xmlns="http://www.w3.org/2000/svg"
                class="h-6 w-6"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
            >
                <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="2"
                    d="M6 18L18 6M6 6l12 12"
                />
            </svg>
        </button>
    </div>
</div>

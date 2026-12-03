<script lang="ts">
    export let name = '';
    export let email = '';
    export let picture = '';
    export let large = false;
    let failed = false;
    $: if (picture) failed = false;
</script>

<span class="avatar" class:large aria-hidden="true">
    {#if picture && !failed}<img src={picture} alt="" referrerpolicy="no-referrer" on:error={() => failed = true} />
    {:else}<span>{(name || email || 'G').charAt(0).toUpperCase()}</span>{/if}
</span>

<style>
    .avatar{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;flex-shrink:0;border-radius:50%;background:#303543;color:#cad5ef;border:1px solid #ffffff12;font-size:12px;font-weight:600;overflow:hidden}
    .avatar.large{width:40px;height:40px;font-size:15px}
    img{width:100%;height:100%;object-fit:cover}
</style>

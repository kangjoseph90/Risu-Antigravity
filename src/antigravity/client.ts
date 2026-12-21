const LEGACY_IDE_USER_AGENT = 'antigravity/ide/2.5.5 (aidev_client; os_type=windows; arch=amd64)';
const ARGON_USER_AGENT = 'antigravity/cli/1.3.6 (aidev_client; os_type=windows; arch=amd64; auth_method=consumer)';

export const CLI_USER_AGENT = 'antigravity/cli/1.5.8 (aidev_client; os_type=windows; arch=amd64; auth_method=consumer)';

// Catalog discovery uses the current official CLI build without changing generation clients.
export const CATALOG_USER_AGENT = 'antigravity/cli/1.6.1 (aidev_client; os_type=windows; arch=amd64; auth_method=consumer)';

const HELIUM_USER_AGENT = 'antigravity/cli/1.6.1 (aidev_client; os_type=windows; arch=amd64; auth_method=consumer)';

const NEON_USER_AGENT = 'antigravity/cli/1.5.12 (aidev_client; os_type=windows; arch=amd64; auth_method=consumer)';

export function getGenerationUserAgent(model: unknown): string {
    // Argon is served to CLI/app clients; the legacy IDE client gets HTTP 404.
    const isArgon = typeof model === 'string'
        && /^gemini-4-argon(?:-(?:low|medium|high))?$/.test(model);
    const isHydrogen = typeof model === 'string'
        && /^gemini-4-hydrogen(?:-(?:low|medium|high|xhigh))?$/.test(model);
    const isCarbon = typeof model === 'string'
        && /^gemini-4-carbon(?:-(?:low|medium|high))?$/.test(model);
    const isNeon = typeof model === 'string'
        && /^gemini-4-neon(?:-(?:low|medium|high|xhigh))?$/.test(model);
    const isHelium = typeof model === 'string'
        && /^gemini-helium(?:-(?:low|medium|high|xhigh))?$/.test(model);
    if (isHelium) return HELIUM_USER_AGENT;
    if (isNeon) return NEON_USER_AGENT;
    return (isHydrogen || isCarbon) ? CLI_USER_AGENT : isArgon ? ARGON_USER_AGENT : LEGACY_IDE_USER_AGENT;
}

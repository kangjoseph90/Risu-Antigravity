import type { AccountSummary } from './index';

const names: Record<string, string> = {
    'free': 'Free', 'free-tier': 'Free',
    'g1-plus-tier': 'Google AI Plus', 'g1-pro-tier': 'Google AI Pro', 'g1-ultra-tier': 'Google AI Ultra',
};
/** Paid entitlement is distinct from the base current tier and the allowed/onboarding tier list. */
export function readAccountTier(data: any): { serviceTier: string; serviceTierId: string } | undefined {
    const tier = data?.paidTier?.id || data?.paidTier?.name ? data.paidTier : data?.currentTier;
    if (!tier || (typeof tier.name !== 'string' && typeof tier.id !== 'string')) return;
    return { serviceTier: typeof tier.name === 'string' && tier.name ? tier.name : tier.id || '',
        serviceTierId: typeof tier.id === 'string' ? tier.id : '' };
}
/** Prefer the server's plan name; preserve unknown enterprise/trial variants rather than guessing access. */
export function formatAccountTier(account: Pick<AccountSummary, 'serviceTier' | 'serviceTierId'>): string {
    const label = account.serviceTier.trim();
    if ((!label || /^antigravity$/i.test(label) || label === account.serviceTierId) && names[account.serviceTierId || '']) return names[account.serviceTierId!];
    if (names[label.toLowerCase()]) return names[label.toLowerCase()];
    const consumer = /^(?:google ai )?(pro|ultra|plus)$/i.exec(label)?.[1];
    if (consumer) return `Google AI ${consumer[0].toUpperCase()}${consumer.slice(1).toLowerCase()}`;
    return label || names[account.serviceTierId || ''] || account.serviceTierId || 'Plan unavailable';
}

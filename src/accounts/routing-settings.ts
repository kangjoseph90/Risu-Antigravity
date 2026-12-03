export type RoutingMode = 'manual' | 'fallback' | 'round-robin';
export interface RoutingSettings {
    mode: RoutingMode;
    excludedAccountIds: string[];
}
export const defaultRouting = (): RoutingSettings => ({ mode: 'manual', excludedAccountIds: [] });
export function parseRoutingSettings(value: unknown, accountIds: Set<string>): RoutingSettings {
    const data = value as RoutingSettings;
    if (!data || !['manual', 'fallback', 'round-robin'].includes(data.mode)
        || !Array.isArray(data.excludedAccountIds) || data.excludedAccountIds.some(id => typeof id !== 'string')) {
        throw new Error('Invalid account routing settings.');
    }
    return { mode: data.mode, excludedAccountIds: [...new Set(data.excludedAccountIds)].filter(id => accountIds.has(id)) };
}

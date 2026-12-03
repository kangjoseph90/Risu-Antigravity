export interface QuotaBucket {
    window: string;
    displayName: string;
    remainingFraction: number | null;
    resetTime: string;
}
export interface QuotaGroup {
    displayName: string;
    description: string;
    buckets: QuotaBucket[];
}
export function parseQuotaGroups(data: any): QuotaGroup[] {
    if (!data || !Array.isArray(data.groups)) throw new Error('Invalid quota response.');
    return data.groups.map((group: any) => ({
        displayName: typeof group.displayName === 'string' ? group.displayName : 'Usage',
        description: typeof group.description === 'string' ? group.description : '',
        buckets: (Array.isArray(group.buckets) ? group.buckets : []).filter((bucket: any) => bucket.disabled !== true).map((bucket: any) => ({
            window: String(bucket.window || ''), displayName: String(bucket.displayName || ''),
            remainingFraction: typeof bucket.remainingFraction === 'number' && Number.isFinite(bucket.remainingFraction)
                ? Math.max(0, Math.min(1, bucket.remainingFraction)) : null,
            resetTime: typeof bucket.resetTime === 'string' ? bucket.resetTime : '',
        })).sort((a: QuotaBucket, b: QuotaBucket) => windowOrder(a.window) - windowOrder(b.window)),
    }));
}
function windowOrder(window: string): number { return window === 'weekly' ? 0 : window === '5h' ? 1 : 2; }
export function quotaWindowLabel(bucket: QuotaBucket): string {
    return bucket.window === 'weekly' ? 'Weekly' : bucket.window === '5h' ? '5 hours' : bucket.displayName || bucket.window || 'Limit';
}
export function quotaGroupLabel(group: QuotaGroup): string {
    return /^gemini/i.test(group.displayName) ? 'Gemini' : /claude.*gpt/i.test(group.displayName) ? 'Claude / GPT' : group.displayName;
}
export function limitingFraction(group: QuotaGroup): number | null {
    const values = group.buckets.map(bucket => bucket.remainingFraction).filter((n): n is number => n !== null);
    return values.length ? Math.min(...values) : null;
}
export function remainingLabel(fraction: number | null): string { return fraction === null ? '—' : `${Math.round(fraction * 100)}%`; }
export function resetLabel(resetTime: string, now = Date.now()): string {
    if (!resetTime || !Number.isFinite(Date.parse(resetTime))) return '';
    const minutes = Math.ceil((Date.parse(resetTime) - now) / 60_000);
    if (minutes <= 0) return 'Resetting';
    const days = Math.floor(minutes / 1440); const hours = Math.floor(minutes % 1440 / 60);
    return days ? `${days}d ${hours}h` : hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`;
}
export function updatedLabel(updatedAt: number | undefined, now = Date.now()): string {
    if (!updatedAt) return 'Not updated yet';
    const minutes = Math.max(0, Math.floor((now - updatedAt) / 60_000));
    return minutes ? `Updated ${minutes}m ago` : 'Updated just now';
}

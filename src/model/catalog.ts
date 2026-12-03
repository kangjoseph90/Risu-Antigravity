import { getModel, getRequestModelId, getVisibleModels, getReasoningLevels, type Model } from './list';
import type { ReasoningLevel } from '../shared/types';

export interface ModelCatalog { requestIds: string[]; exhaustedUntil?: Record<string, number>; }
export function parseModelCatalog(data: any): ModelCatalog {
    if (!data || !data.models || typeof data.models !== 'object' || Array.isArray(data.models)) throw new Error('Invalid model catalog.');
    // Quota exhaustion does not remove model access. Only actual enabled catalog IDs count.
    const entries = Object.entries(data.models).filter(([id, value]: [string, any]) => value && typeof value === 'object'
        && !id.endsWith('-disabled') && value.disabled !== true && value.isDisabled !== true && value.enabled !== false);
    const exhaustedUntil: Record<string, number> = {};
    for (const [id, value] of entries as [string, any][]) {
        const quota = value.quotaInfo;
        // Only a model's explicit quota mapping can exclude it; never guess a shared group from its name.
        const reset = typeof quota?.resetTime === 'string' ? Date.parse(quota.resetTime) : NaN;
        if (quota?.remainingFraction === 0 && Number.isFinite(reset)) exhaustedUntil[id] = reset;
    }
    return { requestIds: entries.map(([id]) => id), ...(Object.keys(exhaustedUntil).length ? { exhaustedUntil } : {}) };
}
/** Access choices stay visible while quotas are exhausted or an account is cooling down. */
export function mergeModelCatalogs(catalogs: (ModelCatalog | undefined)[]): ModelCatalog | undefined {
    const known = catalogs.filter((catalog): catalog is ModelCatalog => !!catalog);
    return known.length ? { requestIds: [...new Set(known.flatMap(catalog => catalog.requestIds))] } : undefined;
}
export function availableReasoningLevels(catalog: ModelCatalog | undefined, modelId: string): ReasoningLevel[] {
    if (!catalog) return [];
    return getReasoningLevels(modelId).filter(level => catalog.requestIds.includes(getRequestModelId(modelId, level)));
}
export function isModelAvailable(catalog: ModelCatalog | undefined, modelId: string): boolean {
    if (!catalog) return false;
    const model = getModel(modelId);
    return model?.reasoningIds ? availableReasoningLevels(catalog, modelId).length > 0
        : catalog.requestIds.includes(model?.requestId || modelId);
}
export function availableModels(catalog: ModelCatalog | undefined, showOlder: boolean, currentModelId: string): Model[] {
    return getVisibleModels(showOlder, currentModelId).filter(model => isModelAvailable(catalog, model.id));
}
export function isSelectionAvailable(catalog: ModelCatalog | undefined, modelId: string, level?: ReasoningLevel): boolean {
    return !!catalog?.requestIds.includes(getRequestModelId(modelId, level));
}

import { getModel, getRequestModelId, getVisibleModels, getReasoningLevels, type Model } from './list';
import type { ReasoningLevel } from '../shared/types';

export interface ModelCatalog { requestIds: string[]; }
export function parseModelCatalog(data: any): ModelCatalog {
    if (!data || !data.models || typeof data.models !== 'object' || Array.isArray(data.models)) throw new Error('Invalid model catalog.');
    // Quota exhaustion does not remove model access. Only actual enabled catalog IDs count.
    return { requestIds: Object.entries(data.models).filter(([id, value]: [string, any]) => value && typeof value === 'object'
        && !id.endsWith('-disabled') && value.disabled !== true && value.isDisabled !== true && value.enabled !== false).map(([id]) => id) };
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

import { RisuAPI } from '../api';
import { MODEL_CONFIG } from '../plugin';
import { RequestType } from '../shared/types';
import { DEFAULT_MODEL_ID } from './list';
import { normalizeModelConfig, type ModelConfiguration } from './config';

type ModelConfig = Partial<Record<RequestType, ModelConfiguration>>;

export class ModelManager {
    private static config: ModelConfig = {};
    private static writes: Promise<void> = Promise.resolve();

    static async init(): Promise<void> {
        await this.flush();
        try {
            const raw = await RisuAPI.getArg(MODEL_CONFIG);
            const stored = raw && raw !== 'undefined' ? JSON.parse(String(raw)) : {};
            this.config = {};
            for (const type of Object.values(RequestType)) {
                if (stored[type]) this.config[type] = normalizeModelConfig(stored[type]);
            }
        } catch { this.config = {}; }
    }
    static getConfig(type: RequestType): ModelConfiguration {
        return this.config[type] ?? normalizeModelConfig({ model_id: DEFAULT_MODEL_ID, parameters: {} });
    }
    static setConfig(type: RequestType, config: ModelConfiguration): void {
        this.config[type] = normalizeModelConfig(config);
        const serialized = JSON.stringify(this.config);
        this.writes = this.writes.catch(() => {}).then(() => RisuAPI.setArg(MODEL_CONFIG, serialized));
    }
    static flush(): Promise<void> { return this.writes; }
}

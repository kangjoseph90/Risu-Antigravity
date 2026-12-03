import { getAllArgNames, RISU_ARGS, QUICK_BACKUP, ACCOUNTS } from "../plugin";
import { Logger } from "./logger";
import { RisuAPI } from "../api";
import { ModelManager } from "../model"
import { downloadFile, readFileAsText } from "../shared/util";
import { AppEvent, eventEmitter } from "./events";

import { AccountManager, accountsFromBackup } from '../accounts';

const legacyAccountArgs = new Set(['is_logged_in', 'access_token', 'access_token_expires', 'refresh_token', 'project_id', 'service_tier', 'opt_out', 'credit_overage']);

interface BackupData {
    version: string;
    timestamp: string;
    data: {
        [key: string]: string;
    };
}

/**
 * backup,
 * restore,
 * hasBackup,
 * getBackupTimestamp
 */
export class BackupManager {
    private static readonly DB_NAME = 'risu-antigravity';
    private static readonly STORE_NAME = 'backups';
    private static readonly BACKUP_KEY = 'latest_backup';
    private static readonly VERSION = '1.0';

    static async backup(): Promise<boolean> {
        try {
            const backupData = await this.gatherData();

            // Keep credential backups in this plugin’s scoped arguments.
            await this.saveBackup(backupData);
            return true;
        } catch (e) {
            Logger.error('Backup failed:', e);
            return false;
        }
    }

    static async restore(): Promise<boolean> {
        try {
            const backupData = await this.loadBackup();
            
            if (!backupData) {
                Logger.warn('No backup found');
                return false;
            }

            await this.applyData(backupData);

            return true;
        } catch (e) {
            Logger.error('Restore failed:', e);
            return false;
        }
    }

    static async exportBackupToFile(): Promise<boolean> {
        try {
            const backupData = await this.gatherData();
            const jsonString = JSON.stringify(backupData, null, 2);
            const date = new Date().toISOString().split('T')[0];
            downloadFile(jsonString, `risu-antigravity-backup-${date}.json`, 'application/json');
            return true;
        } catch (e) {
            Logger.error('Export failed:', e);
            return false;
        }
    }

    static async importBackupFromFile(file: File): Promise<boolean> {
        return this.importBackupFromText(await readFileAsText(file));
    }

    static async importBackupFromText(jsonString: string): Promise<boolean> {
        try {
            const backupData = JSON.parse(jsonString) as BackupData;

            // Basic validation
            if (!backupData || backupData.version !== this.VERSION || !backupData.data || typeof backupData.data !== 'object' || Array.isArray(backupData.data)) {
                throw new Error('Invalid or incompatible backup file.');
            }

            await this.applyData(backupData);
            return true;
        } catch (e) {
            Logger.error('Import failed: invalid or unavailable settings.');
            return false;
        }
    }

    private static async gatherData(): Promise<BackupData> {
        await ModelManager.flush();
        const backupData: BackupData = {
            version: this.VERSION,
            timestamp: new Date().toISOString(),
            data: {}
        };

        // 등록된 모든 arg 데이터 수집 (자동)
        const argNames = getAllArgNames().filter(name => !legacyAccountArgs.has(name));
        await AccountManager.flush();
        for (const argName of argNames) {
            const value = (await RisuAPI.getArg(argName));
            if (value !== undefined) {
                backupData.data[argName] = String(value);
            }
        }
        return backupData;
    }

    private static async applyData(backupData: BackupData): Promise<void> {
        await ModelManager.flush();
        if (!backupData || backupData.version !== this.VERSION || !backupData.data || typeof backupData.data !== 'object' || Array.isArray(backupData.data)
            || Object.values(backupData.data).some(value => typeof value !== 'string')) throw new Error('Invalid backup settings.');
        // Validate all account data before writing any settings. Never migrate on startup or ordinary reads.
        const accounts = accountsFromBackup(backupData.data);
        const entries = Object.entries(backupData.data).filter(([name]) => this.isValidArgName(name) && name !== ACCOUNTS && !legacyAccountArgs.has(name))
            .map(([name, value]) => {
                if (name === 'model_config') {
                    const parsed = JSON.parse(value);
                    if (parsed.version === 3 && parsed.requests) return [name, JSON.stringify(parsed.requests)];
                }
                return [name, value];
            });
        if (accounts) {
            await AccountManager.replace(accounts);
            // Retire old credential slots only during an explicit settings import/restore.
            for (const name of legacyAccountArgs) {
                await RisuAPI.setArg(name, ['is_logged_in', 'opt_out', 'credit_overage'].includes(name) ? 0 : '');
            }
        }
        for (const [name, value] of entries) await RisuAPI.setArg(name, value);
        
        eventEmitter.emit(AppEvent.BACKUP_RESTORE);
        await ModelManager.init();
    }

    static async hasBackup(): Promise<boolean> {
        try {
            const backupData = await this.loadBackup();
            return backupData !== null;
        } catch (e) {
            return false;
        }
    }

    static async getBackupTimestamp(): Promise<string | null> {
        try {
            const backupData = await this.loadBackup();
            return backupData?.timestamp || null;
        } catch (e) {
            return null;
        }
    }

    private static async saveBackup(backup: BackupData): Promise<void> {
        await RisuAPI.setArg(QUICK_BACKUP, JSON.stringify(backup));
    }

    private static async loadBackup(): Promise<BackupData | null> {
        const value = await RisuAPI.getArg(QUICK_BACKUP);
        return value && value !== 'undefined' ? JSON.parse(String(value)) as BackupData : this.loadFromIndexedDB();
    }

    private static loadFromIndexedDB(): Promise<BackupData | null> {
        return new Promise((resolve, reject) => {
            try {
                const request = indexedDB.open(this.DB_NAME, 1);

                request.onerror = () => reject(request.error);

                request.onsuccess = () => {
                    const db = request.result;
                    const transaction = db.transaction([this.STORE_NAME], 'readonly');
                    const store = transaction.objectStore(this.STORE_NAME);
                    
                    const getRequest = store.get(this.BACKUP_KEY);
                    getRequest.onerror = () => reject(getRequest.error);
                    getRequest.onsuccess = () => resolve(getRequest.result || null);
                };

                request.onupgradeneeded = (event) => {
                    const db = (event.target as IDBOpenDBRequest).result;
                    if (!db.objectStoreNames.contains(this.STORE_NAME)) {
                        db.createObjectStore(this.STORE_NAME);
                    }
                };
            } catch (e) {
                reject(e);
            }
        });
    }

    private static isValidArgName(argName: string): boolean {
        return argName !== QUICK_BACKUP && Object.prototype.hasOwnProperty.call(RISU_ARGS, argName);
    }

    static async clearBackup(): Promise<boolean> {
        try {
            await RisuAPI.setArg(QUICK_BACKUP, '');
            await new Promise<void>((resolve, reject) => {
                const request = indexedDB.open(this.DB_NAME, 1);

                request.onerror = () => reject(request.error);

                request.onsuccess = () => {
                    const db = request.result;
                    const transaction = db.transaction([this.STORE_NAME], 'readwrite');
                    const store = transaction.objectStore(this.STORE_NAME);
                    
                    const deleteRequest = store.delete(this.BACKUP_KEY);
                    deleteRequest.onerror = () => reject(deleteRequest.error);
                    deleteRequest.onsuccess = () => resolve();
                };

                request.onupgradeneeded = (event) => {
                    const db = (event.target as IDBOpenDBRequest).result;
                    if (!db.objectStoreNames.contains(this.STORE_NAME)) {
                        db.createObjectStore(this.STORE_NAME);
                    }
                };
            });
            return true;
        } catch (e) {
            Logger.error('Clear backup failed:', e);
            return false;
        }
    }
}

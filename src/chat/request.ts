import type { GlobalFetchResult } from "../api";
import { AntigravityManager } from "../antigravity";
import { accountRouter } from '../accounts/router';
import { handleResponse, handleStreamResponse, StreamAPIError } from './response';
import type { PluginV2ProviderResult } from '../api';

export async function requestGenerateContent(body: any, abortSignal?: AbortSignal, accountId?: string): Promise<GlobalFetchResult> {
    return AntigravityManager.risuFetchAntigravity('generateContent', {
        method: 'POST',
        body: body,
        headers: { 'Content-Type': 'application/json' },
        abortSignal: abortSignal
    }, accountId);
}

export async function requestGenerateStreamContent(body: any, abortSignal?: AbortSignal, accountId?: string): Promise<Response> {
    return AntigravityManager.nativeFetchAntigravity('streamGenerateContent?alt=sse', {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'Content-Type': 'application/json' },
        signal: abortSignal
    }, accountId);
}

export async function generateWithRouting(body: any, stream: boolean, signal?: AbortSignal): Promise<PluginV2ProviderResult> {
    return accountRouter.execute(body.model, async (accountId, attemptSignal) => {
        if (!stream) {
            const result = await requestGenerateContent(body, attemptSignal, accountId);
            return { value: handleResponse(result), status: result.status, headers: result.headers };
        }
        const response = await requestGenerateStreamContent(body, attemptSignal, accountId);
        const headers = Object.fromEntries(response.headers.entries());
        if (!response.ok) {
            const result = await handleStreamResponse(response, attemptSignal);
            return { value: result, status: response.status, headers };
        }
        try {
            const { finished, ...value } = await handleStreamResponse(response, attemptSignal);
            return { value, status: 200, headers, finished };
        } catch (error) {
            if (!(error instanceof StreamAPIError)) throw error;
            return { value: { success: false, content: error.message }, status: error.status, headers };
        }
    }, signal);
}

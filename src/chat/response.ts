import type { GlobalFetchResult, PluginV2ProviderResult } from '../api';
import { extractContent, formatResult } from './format';
import type { GeminiResponse } from './types';
import { abortable, checkAborted } from '../shared/abort';

export class StreamAPIError extends Error {
    constructor(public status: number) { super(`Model stream failed (HTTP ${status}).`); }
}
export function handleResponse(result: GlobalFetchResult): PluginV2ProviderResult {
    if (!result.ok) return { success: false, content: `Error: ${result.status} ${JSON.stringify(result.data)}` };
    const response = result.data?.response as GeminiResponse;
    if (!response) return { success: false, content: 'Invalid response from model' };
    const { content, thoughts } = extractContent(response);
    if (!content && !thoughts) return { success: false, content: 'Empty response from model' };
    return { success: true, content: formatResult(content, thoughts) };
}

/** Wait for the first output before committing this account; later failures only error this stream. */
export async function handleStreamResponse(response: Response, signal?: AbortSignal): Promise<PluginV2ProviderResult & { finished?: Promise<void> }> {
    if (!response.ok) return { success: false, content: `Error: ${response.status} ${await response.text()}` };
    if (!response.body) return { success: false, content: 'No response body' };
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const cancel = () => { void reader.cancel(signal?.reason).catch(() => {}); };
    signal?.addEventListener('abort', cancel, { once: true });
    let finish!: () => void;
    const finished = new Promise<void>(resolve => { finish = resolve; });
    const cleanup = () => { signal?.removeEventListener('abort', cancel); finish(); };

    async function* events(): AsyncGenerator<any> {
        let buffer = '';
        let data: string[] = [];
        function consume(line: string): string | undefined {
            if (!line) { const message = data.length ? data.join('\n') : undefined; data = []; return message; }
            if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
        }
        while (true) {
            checkAborted(signal);
            const part = await abortable(reader.read(), signal);
            checkAborted(signal);
            buffer += part.done ? decoder.decode() : decoder.decode(part.value, { stream: true });
            let newline: number;
            while ((newline = buffer.indexOf('\n')) >= 0) {
                const line = buffer.slice(0, newline).replace(/\r$/, ''); buffer = buffer.slice(newline + 1);
                const message = consume(line);
                if (message === '[DONE]') return;
                if (message) yield JSON.parse(message);
            }
            if (part.done) {
                if (buffer) consume(buffer.replace(/\r$/, ''));
                const message = consume('');
                if (message && message !== '[DONE]') yield JSON.parse(message);
                return;
            }
        }
    }
    async function* output(): AsyncGenerator<string> {
        let thinking = false;
        try {
            for await (const data of events()) {
                if (data?.error) throw new StreamAPIError(Number(data.error.code) || 500);
                for (const part of data?.response?.candidates?.[0]?.content?.parts || []) {
                    if (typeof part.text !== 'string' || !part.text) continue;
                    if (part.thought && !thinking) { thinking = true; yield '<Thoughts>\n\n'; }
                    else if (!part.thought && thinking) { thinking = false; yield '\n\n</Thoughts>\n\n'; }
                    yield part.text;
                }
            }
            if (thinking) yield '\n\n</Thoughts>\n\n';
        } finally {
            await reader.cancel().catch(() => {});
            reader.releaseLock(); cleanup();
        }
    }
    const iterator = output();
    let first: IteratorResult<string>;
    try { first = await iterator.next(); }
    catch (error) { cleanup(); throw error; }
    if (first.done) return { success: false, content: 'Empty response from model' };
    const stream = new ReadableStream<string>({
        start(controller) { controller.enqueue(first.value); },
        async pull(controller) {
            try {
                const next = await iterator.next();
                if (next.done) controller.close(); else controller.enqueue(next.value);
            } catch (error) { controller.error(error); }
        },
        async cancel(reason) {
            await reader.cancel(reason).catch(() => {});
            await iterator.return(undefined); cleanup();
        },
    });
    return { success: true, content: stream, finished };
}

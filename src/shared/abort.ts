export function checkAborted(signal?: AbortSignal): void {
    if (signal?.aborted) throw signal.reason || new DOMException('Cancelled', 'AbortError');
}
/** Stop waiting even if a host adapter does not settle its promise on cancellation. */
export function abortable<T>(operation: Promise<T>, signal?: AbortSignal): Promise<T> {
    if (!signal) return operation;
    return new Promise((resolve, reject) => {
        const abort = () => reject(signal.reason || new DOMException('Cancelled', 'AbortError'));
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
        operation.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    });
}

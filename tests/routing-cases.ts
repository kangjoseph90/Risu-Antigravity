import assert from 'node:assert/strict';
import test from 'node:test';
import { get } from 'svelte/store';
import { AccountRouter, retryDelay, type RoutedAttempt } from '../src/accounts/router';
import type { AccountState, AccountSummary } from '../src/accounts';
import { defaultRouting, parseRoutingSettings, type RoutingMode } from '../src/accounts/routing-settings';
import { parseModelCatalog, mergeModelCatalogs } from '../src/model/catalog';
import { routingSelection } from '../src/accounts/selection';
import { AccountAuthError } from '../src/shared/errors';
import { handleStreamResponse, StreamAPIError } from '../src/chat/response';

const model = 'gemini-4-carbon-low';
function fixture(mode: RoutingMode = 'fallback', ids = ['a', 'b', 'c']) {
    const accounts = ids.map(id => ({ id, email: `${id}@example.test`, name: id })) as AccountSummary[];
    const state = { accounts, activeAccountId: ids[0] || null, routing: { mode, excludedAccountIds: [] as string[] } };
    const catalogs = Object.fromEntries(ids.map(id => [id, parseModelCatalog({ models: { [model]: {}, other: {} } })]));
    const clock = { now: 1_000_000 };
    const refreshes: string[] = [];
    const deps = { list: async () => state, catalogs: async () => catalogs, now: () => clock.now,
        refreshAuth: async (id: string) => { refreshes.push(id); }, deadlineMs: 2000 };
    return { state, catalogs, clock, refreshes, deps, router: new AccountRouter(deps) };
}
const ok = (value: string): RoutedAttempt<string> => ({ status: 200, value });
const fail = (status: number, headers?: Record<string, string>): RoutedAttempt<string> => ({ status, headers, value: `HTTP ${status}` });
function gate<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(done => { resolve = done; });
    return { promise, resolve };
}
async function readAll(stream: ReadableStream): Promise<string> {
    const reader = stream.getReader(); let text = '';
    while (true) { const item = await reader.read(); if (item.done) break; text += item.value; }
    return text;
}
const frame = (text: string) => `data: ${JSON.stringify({ response: { candidates: [{ content: { parts: [{ text }] } }] } })}\n\n`;
const errorFrame = (code: number) => `data: ${JSON.stringify({ error: { code } })}\n\n`;

test('routing settings default to manual, validate imported modes, and preserve only known excluded IDs', () => {
    assert.equal(defaultRouting().mode, 'manual');
    assert.deepEqual(parseRoutingSettings({ mode: 'round-robin', excludedAccountIds: ['a', 'a', 'removed'] }, new Set(['a'])), { mode: 'round-robin', excludedAccountIds: ['a'] });
    for (const value of [null, { mode: 'random', excludedAccountIds: [] }, { mode: 'fallback', excludedAccountIds: [1] }]) assert.throws(() => parseRoutingSettings(value, new Set()));
});

test('manual routing uses only the selected account without catalog lookups or fallback', async () => {
    const f = fixture('manual'); f.state.activeAccountId = 'b';
    f.deps.catalogs = async () => { throw new Error('Manual mode should not query catalogs'); };
    const calls: string[] = [];
    assert.equal(await f.router.execute(model, async id => { calls.push(id); return fail(429); }), 'HTTP 429');
    assert.deepEqual(calls, ['b']); assert.equal(f.state.activeAccountId, 'b');
    f.state.activeAccountId = null;
    await assert.rejects(f.router.execute(model, async () => ok('bad')), /Select an account/);
});

test('fallback keeps the selected identity, exact request ID and pool exclusions; rate limits are model-scoped', async () => {
    const f = fixture(); f.state.activeAccountId = 'b'; f.state.routing.excludedAccountIds = ['c'];
    let calls: string[] = [];
    assert.equal(await f.router.execute(model, async id => { calls.push(id); return id === 'b' ? fail(429, { 'Retry-After': '120' }) : ok(id); }), 'a');
    assert.deepEqual(calls, ['b', 'a']); assert.equal(f.state.activeAccountId, 'b');
    calls = []; await f.router.execute(model, async id => { calls.push(id); return ok(id); }); assert.deepEqual(calls, ['a']);
    assert.equal(await f.router.execute('other', async id => ok(id)), 'b');
    f.clock.now += 120_000; assert.equal(await f.router.execute(model, async id => ok(id)), 'a');
    f.catalogs.b = parseModelCatalog({ models: { 'gemini-4-carbon-high': {} } });
    assert.equal(await f.router.execute(model, async id => ok(id)), 'a');
});

test('sticky fallback stays on the winner after recovery, moves again on failure, and respects explicit user selection', async () => {
    const f = fixture();
    assert.equal(await f.router.execute(model, async id => id === 'a' ? fail(429) : ok(id)), 'b');
    f.clock.now += 120_000;
    assert.equal(await f.router.execute(model, async id => ok(id)), 'b');
    assert.equal(await f.router.execute('other', async id => ok(id)), 'a');
    assert.equal(await f.router.execute(model, async id => id === 'b' ? fail(503) : ok(id)), 'a');
    f.clock.now += 120_000;
    f.state.activeAccountId = 'b'; f.router.preferSelectedAccount();
    assert.equal(await f.router.execute(model, async id => ok(id)), 'b');
    f.state.routing.excludedAccountIds = ['b'];
    assert.equal(await f.router.execute(model, async id => ok(id)), 'a');
});

test('late successes cannot undo sticky failover or an explicit preference made during the request', async () => {
    const f = fixture(); const started = gate<void>(); const release = gate<void>();
    const old = f.router.execute(model, async id => { started.resolve(); await release.promise; return ok(id); });
    await started.promise;
    assert.equal(await f.router.execute(model, async id => id === 'a' ? fail(429) : ok(id)), 'b');
    release.resolve(); assert.equal(await old, 'a');
    f.clock.now += 120_000;
    assert.equal(await f.router.execute(model, async id => ok(id)), 'b');
    const g = fixture(); const entered = gate<void>(); const finish = gate<void>();
    const pending = g.router.execute(model, async id => { entered.resolve(); await finish.promise; return ok(id); });
    await entered.promise; g.state.activeAccountId = 'b'; g.router.preferSelectedAccount();
    finish.resolve(); await pending;
    assert.equal(await g.router.execute(model, async id => ok(id)), 'b');
});

test('round-robin reserves turns for simultaneous requests, keeps per-model cursors, and handles pool changes', async () => {
    const f = fixture('round-robin'); const started = gate<void>(); const release = gate<void>(); const calls: string[] = [];
    const requests = Array.from({ length: 6 }, () => f.router.execute(model, async id => {
        calls.push(id); if (calls.length === 6) started.resolve(); await release.promise; return ok(id);
    }));
    await started.promise; assert.deepEqual(calls, ['a', 'b', 'c', 'a', 'b', 'c']);
    release.resolve(); await Promise.all(requests);
    assert.equal(await f.router.execute('other', async id => ok(id)), 'a');
    f.state.routing.excludedAccountIds = ['b'];
    assert.equal(await f.router.execute(model, async id => ok(id)), 'a');
    assert.equal(await f.router.execute(model, async id => ok(id)), 'c');
});

test('an exhausted pool returns the first quota error after one attempt per account', async () => {
    for (const mode of ['fallback', 'round-robin'] as const) {
        const f = fixture(mode); const calls: string[] = [];
        const original = { success: false, content: 'Quota exhausted; resets in 5 hours.' };
        const result = await f.router.execute(model, async id => {
            calls.push(id);
            return { status: 429, value: id === 'a' ? original : { success: false, content: `Quota exhausted for ${id}` } };
        });
        assert.equal(result, original);
        assert.deepEqual(calls, ['a', 'b', 'c']);
        await assert.rejects(f.router.execute(model, async () => { throw new Error('Held accounts must not retry'); }), /No available account/);
    }
});

test('401 refreshes once on the same account; failed sign-in is held until explicit reset', async () => {
    const f = fixture(); const calls: string[] = [];
    assert.equal(await f.router.execute(model, async id => { calls.push(id); return calls.length === 1 ? fail(401) : ok(id); }), 'a');
    assert.deepEqual(calls, ['a', 'a']); assert.deepEqual(f.refreshes, ['a']);
    calls.length = 0; f.refreshes.length = 0;
    assert.equal(await f.router.execute(model, async id => { calls.push(id); return id === 'a' ? fail(401) : ok(id); }), 'b');
    assert.deepEqual(calls, ['a', 'a', 'b']); assert.deepEqual(f.refreshes, ['a']);
    assert.equal(await f.router.execute('other', async id => ok(id)), 'b');
    f.router.reset('a'); assert.equal(await f.router.execute(model, async id => ok(id)), 'a');
});

test('authentication failures can fall back before generation, but ambiguous network errors never retry', async () => {
    const f = fixture();
    assert.equal(await f.router.execute(model, async id => { if (id === 'a') throw new AccountAuthError(true); return ok(id); }), 'b');
    const g = fixture(); const calls: string[] = [];
    await assert.rejects(g.router.execute(model, async id => { calls.push(id); throw new TypeError('Connection lost after send'); }), /Connection lost/);
    assert.deepEqual(calls, ['a']);
});

test('400 and policy errors stop immediately; access and temporary server failures only pause that model', async () => {
    for (const status of [400, 422]) {
        const f = fixture(); const calls: string[] = [];
        assert.equal(await f.router.execute(model, async id => { calls.push(id); return fail(status); }), `HTTP ${status}`);
        assert.deepEqual(calls, ['a']); assert.deepEqual(get(f.router).holds, []);
    }
    for (const status of [403, 404, 500, 503]) {
        const f = fixture();
        assert.equal(await f.router.execute(model, async id => id === 'a' ? fail(status) : ok(id)), 'b');
        assert.equal(await f.router.execute(model, async id => ok(id)), 'b');
        assert.equal(await f.router.execute('other', async id => ok(id)), 'a');
    }
    assert.equal(retryDelay({ 'rEtRy-AfTeR': '30' }, 0, 100), 30_000);
    assert.equal(retryDelay({ 'retry-after': 'Thu, 01 Jan 1970 00:01:00 GMT' }, 10_000, 100), 50_000);
    assert.equal(retryDelay({ 'retry-after': 'nonsense' }, 0, 1234), 1234);
});

test('zero quota skips only explicitly mapped model reset windows and does not hide access choices', async () => {
    const f = fixture();
    f.catalogs.a = parseModelCatalog({ models: { [model]: { quotaInfo: { remainingFraction: 0, resetTime: new Date(f.clock.now + 60_000).toISOString() } }, other: {} } });
    assert.ok(f.catalogs.a.requestIds.includes(model));
    assert.equal(await f.router.execute(model, async id => ok(id)), 'b');
    assert.equal(await f.router.execute('other', async id => ok(id)), 'a');
    f.clock.now += 60_000; assert.equal(await f.router.execute(model, async id => ok(id)), 'b');
    assert.deepEqual(mergeModelCatalogs([undefined, f.catalogs.a, f.catalogs.b])?.requestIds, [model, 'other']);
});

test('automatic model choices use checked accounts, while manual choices follow the viewed account', () => {
    const f = fixture(); f.state.routing.excludedAccountIds = ['c'];
    const state = { ...f.state, statuses: { a: { loading: false, catalog: parseModelCatalog({ models: { a: {} } }) }, b: { loading: false, catalog: parseModelCatalog({ models: { b: {} } }) }, c: { loading: false, catalog: parseModelCatalog({ models: { c: {} } }) } } };
    assert.deepEqual(routingSelection(state).catalog?.requestIds, ['a', 'b']);
    state.routing.mode = 'manual'; assert.deepEqual(routingSelection(state).catalog?.requestIds, ['a']);
    state.routing.mode = 'round-robin'; state.routing.excludedAccountIds = ['a', 'b', 'c'];
    assert.match(routingSelection(state).error!, /Check an account/);
    assert.equal(routingSelection(state).catalog, undefined);
});

test('removed or unchecked fallback targets are not used, and turning off automatic mode stops further attempts', async () => {
    const f = fixture(); const calls: string[] = [];
    assert.equal(await f.router.execute(model, async id => {
        calls.push(id); f.state.accounts = f.state.accounts.filter(account => account.id === 'a'); return fail(429);
    }), 'HTTP 429');
    assert.deepEqual(calls, ['a']);
    const g = fixture();
    await assert.rejects(g.router.execute(model, async () => { g.state.routing.mode = 'manual'; return fail(503); }), /settings changed/);
});

test('already-cancelled, cancelled-in-flight, empty pools and deadlines do not dispatch extra attempts', async () => {
    const f = fixture(); let calls = 0; const stopped = new AbortController(); stopped.abort();
    await assert.rejects(f.router.execute(model, async () => { calls++; return ok('bad'); }, stopped.signal), { name: 'AbortError' });
    assert.equal(calls, 0);
    const controller = new AbortController(); const started = gate<void>();
    const pending = f.router.execute(model, async () => { calls++; started.resolve(); return new Promise(() => {}); }, controller.signal);
    const rejected = assert.rejects(pending, { name: 'AbortError' }); await started.promise; controller.abort(); await rejected;
    assert.equal(calls, 1);
    f.state.routing.excludedAccountIds = ['a', 'b', 'c'];
    await assert.rejects(f.router.execute(model, async () => ok('bad')), /No available account/);
    const g = fixture(); g.deps.deadlineMs = 20;
    await assert.rejects(g.router.execute(model, async () => new Promise(() => {})), { name: 'TimeoutError' });
});

test('an SSE error before any output falls back, with no cross-account text mixing', async () => {
    const f = fixture(); const calls: string[] = [];
    const result = await f.router.execute(model, async id => {
        calls.push(id);
        try {
            const { finished, ...value } = await handleStreamResponse(new Response(id === 'a' ? errorFrame(429) : frame('ONLY_B')));
            return { value, status: 200, finished };
        } catch (error) {
            if (!(error instanceof StreamAPIError)) throw error;
            return { value: { success: false, content: '' }, status: error.status };
        }
    });
    assert.deepEqual(calls, ['a', 'b']); assert.equal(await readAll(result.content as ReadableStream), 'ONLY_B');
});

test('a stream failure after the first output never falls back or replays text', async () => {
    const f = fixture(); const calls: string[] = [];
    const result = await f.router.execute(model, async id => {
        calls.push(id); const { finished, ...value } = await handleStreamResponse(new Response(frame('FIRST') + errorFrame(503)));
        return { value, status: 200, finished };
    });
    const reader = (result.content as ReadableStream).getReader();
    assert.equal((await reader.read()).value, 'FIRST'); await assert.rejects(reader.read(), /HTTP 503/);
    assert.deepEqual(calls, ['a']);
});

test('caller cancellation remains connected after a routed stream has returned', async () => {
    const f = fixture(); const controller = new AbortController(); let cancelled = false;
    const result = await f.router.execute(model, async (_id, signal) => {
        const response = new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(frame('START'))); }, cancel() { cancelled = true; } }));
        const { finished, ...value } = await handleStreamResponse(response, signal);
        return { value, status: 200, finished };
    }, controller.signal);
    const reader = (result.content as ReadableStream).getReader(); assert.equal((await reader.read()).value, 'START');
    controller.abort(); await assert.rejects(reader.read(), { name: 'AbortError' }); assert.equal(cancelled, true);
});

test('consumer stream cancellation releases the upstream reader without starting another account', async () => {
    const f = fixture(); let cancelled = false; let calls = 0;
    const result = await f.router.execute(model, async (_id, signal) => {
        calls++;
        const response = new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(frame('START'))); }, cancel() { cancelled = true; } }));
        const { finished, ...value } = await handleStreamResponse(response, signal);
        return { value, status: 200, finished };
    });
    const reader = (result.content as ReadableStream).getReader(); await reader.read();
    await reader.cancel(); assert.equal(cancelled, true); assert.equal(calls, 1);
});

test('stream parsing preserves split UTF-8, CRLF frames, thought boundaries and the final unterminated frame', async () => {
    const thought = `data: ${JSON.stringify({ response: { candidates: [{ content: { parts: [{ text: '생각', thought: true }] } }] } })}\r\n\r\n`;
    const bytes = new TextEncoder().encode(thought + frame('답변').trimEnd());
    const response = new Response(new ReadableStream({ start(c) { for (let i = 0; i < bytes.length; i += 3) c.enqueue(bytes.slice(i, i + 3)); c.close(); } }));
    const result = await handleStreamResponse(response);
    assert.equal(await readAll(result.content as ReadableStream), '<Thoughts>\n\n생각\n\n</Thoughts>\n\n답변');
});

import assert from 'node:assert/strict';
import test from 'node:test';
import type { Account } from '../src/accounts';

// Exercise the same account contract through each branch's actual host adapter.
let values = new Map<string, string | number>();
let fetchMock: (url: string, args: any) => Promise<Response> = async () => Response.json({});
const host = globalThis as any;
const keyName = (key: string) => key.split('::').at(-1)!;
Object.assign(host, {
    getArg: (key: string) => values.get(keyName(key)),
    setArg: (key: string, value: string | number) => { values.set(keyName(key), value); },
    nativeFetch: (url: string, args: any) => fetchMock(url, args),
    risuFetch: async (url: string, args: any) => {
        const response = await fetchMock(url, { ...args, body: JSON.stringify(args.body) });
        return { ok: response.ok, status: response.status, data: await response.json(), headers: {} };
    },
});
for (const name of ['getChar','setChar','addProvider','addRisuScriptHandler','removeRisuScriptHandler','addRisuReplacer','removeRisuReplacer','onUnload']) host[name] = () => {};
host.risuai = {
    getArgument: async (key: string) => values.get(key),
    setArgument: async (key: string, value: string | number) => { values.set(key, value); },
    nativeFetch: (url: string, args: any) => fetchMock(url, args),
};
const { AccountManager, accountsFromBackup, parseAccountState } = await import('../src/accounts');
const { AuthManager } = await import('../src/auth');
const { AntigravityManager } = await import('../src/antigravity');
const { BackupManager } = await import('../src/shared/backup');
const { ModelManager } = await import('../src/model');
// The legacy host binds globals on import, so install its mock before loading routing cases.
await import('./routing-cases');

const account = (id: string, overrides: Partial<Account> = {}): Account => ({
    id, googleId: id, email: `${id}@example.test`, name: id.toUpperCase(), picture: '', accessToken: `access-${id}`,
    refreshToken: `refresh-${id}`, expiresAt: '2035-01-01T00:00:00Z', projectId: `project-${id}`, serviceTier: 'Pro',
    optOut: true, creditOverage: false, ...overrides,
});
async function setup(accounts = [account('a'), account('b')], activeAccountId: string | null = accounts[0]?.id ?? null) {
    await AccountManager.flush();
    values = new Map();
    await AccountManager.replace({ version: 1, accounts, activeAccountId });
}
function deferred<T>() {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>(done => { resolve = done; });
    return { promise, resolve };
}

test('old flat args are ignored on ordinary reads and migrate only through explicit settings import', async () => {
    await setup([]);
    values.delete('accounts');
    const old = {is_logged_in:'1',access_token:'legacy-access',refresh_token:'legacy-refresh',access_token_expires:'2035-01-01T00:00:00Z',
        project_id:'legacy-project',service_tier:'Pro',opt_out:'1',credit_overage:'1'};
    for (const [key,value] of Object.entries(old)) values.set(key,value);
    assert.equal(await AuthManager.isLoggedIn(), false);
    assert.deepEqual((await AccountManager.read()).accounts, []);
    assert.equal(values.has('accounts'), false);
    assert.equal(await BackupManager.importBackupFromText(JSON.stringify({version:'1.0',data:old})), true);
    const state = await AccountManager.read();
    assert.equal(state.accounts.length, 1);
    assert.equal(values.get('access_token'), '');
    assert.equal(values.get('refresh_token'), '');
    assert.equal(values.get('is_logged_in'), 0);
    assert.equal(state.accounts[0].projectId, 'legacy-project');
    assert.equal(state.accounts[0].refreshToken, 'legacy-refresh');
    assert.equal(state.accounts[0].creditOverage, true);
    assert.equal(state.activeAccountId, state.accounts[0].id);
    assert.equal(await AuthManager.isLoggedIn(), true);
});

test('routing mode and participation persist through backups; old imports remain manual and invalid routing is rejected', async () => {
    await setup();
    assert.equal((await AccountManager.list()).routing?.mode, 'manual');
    await AccountManager.setRoutingMode('round-robin');
    await AccountManager.setRoutingIncluded('b', false);
    assert.equal(await BackupManager.backup(), true);
    await AccountManager.setRoutingMode('manual');
    assert.equal(await BackupManager.restore(), true);
    assert.deepEqual((await AccountManager.list()).routing, { mode: 'round-robin', excludedAccountIds: ['b'] });
    const before = JSON.stringify(await AccountManager.read());
    assert.equal(await BackupManager.importBackupFromText(JSON.stringify({ version: '1.0', data: { accounts: JSON.stringify({ ...JSON.parse(before), routing: { mode: 'unknown', excludedAccountIds: [] } }) } })), false);
    assert.equal(JSON.stringify(await AccountManager.read()), before);
    await AccountManager.remove('b');
    assert.deepEqual((await AccountManager.list()).routing?.excludedAccountIds, []);
    await AccountManager.replace({ version: 1, accounts: [account('a')], activeAccountId: 'a' });
    assert.equal((await AccountManager.list()).routing?.mode, 'manual');
});

test('real request adapters rotate normal/SSE generation, pin projects, refresh a rejected token once and fall back on 429', async () => {
    const { accountRouter } = await import('../src/accounts/router');
    const { accountMonitor } = await import('../src/accounts/monitor');
    const { generateWithRouting } = await import('../src/chat/request');
    const model = 'gemini-4-hydrogen-low';
    for (const stream of [false, true]) {
        await setup(); accountMonitor.stop(); accountRouter.reset();
        await AccountManager.setRoutingMode('round-robin');
        const sent: any[] = []; let rejected = false; let refreshes = 0; let limited = false;
        fetchMock = async (url, args) => {
            if (url.includes('oauth2.googleapis.com')) { refreshes++; return Response.json({ access_token: 'renewed-a', expires_in: 3600 }); }
            const who = args.headers.Authorization.endsWith('-a') ? 'a' : 'b';
            if (url.includes('fetchAvailableModels')) return Response.json({ models: { [model]: {} } });
            if (url.includes('retrieveUserQuotaSummary')) return Response.json({ groups: [] });
            if (url.includes('loadCodeAssist')) return Response.json({ cloudaicompanionProject: `project-${who}`, paidTier: { name: 'Pro' } });
            if (url.includes('userinfo')) return Response.json({ id: who, email: `${who}@example.test`, name: who, picture: '' });
            const body = JSON.parse(args.body); sent.push({ who, project: body.project, model: body.model });
            if (who === 'a' && !rejected) { rejected = true; return Response.json({ error: { code: 401 } }, { status: 401 }); }
            if (who === 'a' && limited) return Response.json({ error: { code: 429 } }, { status: 429, headers: { 'Retry-After': '60' } });
            const data = { response: { candidates: [{ content: { parts: [{ text: who.toUpperCase() }] } }] } };
            return stream ? new Response('data: '+JSON.stringify(data)+'\n\n') : Response.json(data);
        };
        const read = async () => {
            const result = await generateWithRouting({ model }, stream);
            if (typeof result.content === 'string') return result.content;
            let value = ''; const reader = result.content.getReader();
            while (true) { const next = await reader.read(); if (next.done) break; value += next.value; }
            return value;
        };
        assert.equal(await read(), 'A'); assert.equal(refreshes, 1);
        assert.equal(await read(), 'B');
        limited = true; assert.equal(await read(), 'B');
        assert.deepEqual(sent.map(item => item.who), ['a', 'a', 'b', 'a', 'b']);
        assert.ok(sent.every(item => item.model === model && item.project === `project-${item.who}`));
        assert.equal((await AccountManager.read()).activeAccountId, 'a');
    }
    accountMonitor.stop(); accountRouter.reset();
});

test('catalog authentication retries use the renewed token and mark accounts that need sign-in', async () => {
    await setup(); let attempts = 0; let refreshes = 0;
    fetchMock = async (url, args) => {
        if (url.includes('oauth2.googleapis.com')) { refreshes++; return Response.json({ access_token: 'renewed-a', expires_in: 3600 }); }
        attempts++;
        return args.headers.Authorization === 'Bearer renewed-a' ? Response.json({ models: {} }) : Response.json({ error: {} }, { status: 401 });
    };
    assert.deepEqual(await AntigravityManager.fetchAvailableModels('a'), { models: {} });
    assert.equal(attempts, 2); assert.equal(refreshes, 1);
    const { AccountMonitor } = await import('../src/accounts/monitor');
    const { AccountAuthError } = await import('../src/shared/errors');
    let expired = true;
    const monitor = new AccountMonitor({ list: () => AccountManager.list(), now: () => 1_000_000,
        profile: async () => ({ name: '', email: '', picture: '' }), tier: async () => ({}),
        quota: async () => { if (expired) throw new AccountAuthError(true); return { groups: [] }; },
        catalog: async () => { if (expired) throw new AccountAuthError(true); return { models: {} }; } });
    let status: any; const unsubscribe = monitor.subscribe(value => status = value);
    await monitor.refresh(); assert.equal(status.statuses.a.authRequired, true);
    expired = false; await monitor.refresh(true); assert.equal(status.statuses.a.authRequired, false);
    unsubscribe(); monitor.stop();
});

test('manual selection, deduplicated sign-in, removal and reload preserve independent identities', async () => {
    await setup();
    await AccountManager.activate('b');
    assert.equal((await AccountManager.require()).accessToken, 'access-b');
    await AccountManager.add(account('new-b', {googleId:'b',email:'B@example.test',accessToken:'new-access',refreshToken:''}));
    let state = await AccountManager.read();
    assert.equal(state.accounts.length, 2);
    assert.equal(state.activeAccountId, 'b');
    assert.equal(state.accounts[1].refreshToken, 'refresh-b');
    const summary = await AccountManager.list();
    assert.equal('accessToken' in summary.accounts[0], false);
    await AccountManager.remove('a');
    assert.equal((await AccountManager.read()).activeAccountId, 'b');
    await AccountManager.remove('b');
    state = await AccountManager.read();
    assert.equal(state.activeAccountId, null);
    await assert.rejects(AccountManager.require());
    await assert.rejects(AccountManager.activate('removed'));
});

test('normal and SSE requests pin account identity across a switch and never enable retired credit overage', async () => {
    for (const stream of [false,true]) {
        await setup([account('a',{expiresAt:'2000-01-01',creditOverage:true}),account('b')]);
        const started = deferred<void>(); const refreshed = deferred<Response>(); const sent: any[] = [];
        fetchMock = async (url, args) => {
            if (url.includes('oauth2.googleapis.com')) { started.resolve(); return refreshed.promise; }
            sent.push({url,headers:args.headers,body:JSON.parse(args.body)});
            return url.includes('streamGenerateContent') ? new Response('data: {"response":{"candidates":[]}}\n\n') : Response.json({response:{}});
        };
        const request = stream
            ? AntigravityManager.nativeFetchAntigravity('streamGenerateContent?alt=sse',{body:JSON.stringify({model:'gemini-4-carbon-low',enabledCreditTypes:['GOOGLE_ONE_AI']})})
            : AntigravityManager.risuFetchAntigravity('generateContent',{body:{model:'gemini-4-carbon-low',enabledCreditTypes:['GOOGLE_ONE_AI']}});
        await started.promise;
        await AccountManager.activate('b');
        refreshed.resolve(Response.json({access_token:'new-access-a',expires_in:3600}));
        await request;
        assert.equal(sent[0].headers.Authorization,'Bearer new-access-a');
        assert.equal(sent[0].body.project,'project-a');
        assert.equal('enabledCreditTypes' in sent[0].body,false);
        await AntigravityManager.risuFetchAntigravity('generateContent',{body:{model:'gemini-4-carbon-low'}});
        assert.equal(sent[1].headers.Authorization,'Bearer access-b');
        assert.equal(sent[1].body.project,'project-b');
        assert.equal('enabledCreditTypes' in sent[1].body,false);
        assert.equal((await AccountManager.require('a')).accessToken,'new-access-a');
        assert.equal((await AccountManager.require('b')).accessToken,'access-b');
    }
});

test('concurrent refreshes are coalesced per account and removed accounts cannot be resurrected', async () => {
    await setup([account('a',{expiresAt:'2000-01-01'}),account('b',{expiresAt:'2000-01-01'})]);
    const gate = deferred<Response>(); const started = deferred<void>(); let count=0;
    fetchMock = async (_url,args) => {
        count++;
        if (new URLSearchParams(args.body).get('refresh_token')==='refresh-a') { started.resolve(); return gate.promise; }
        return Response.json({access_token:'renewed-b',refresh_token:'rotated-b',expires_in:3600});
    };
    const one = AuthManager.getAccessToken('a');
    await started.promise;
    const two = AuthManager.getAccessToken('a');
    assert.equal(await AuthManager.getAccessToken('b'),'renewed-b');
    await AccountManager.remove('a');
    gate.resolve(Response.json({access_token:'renewed-a',expires_in:3600}));
    const outcomes = await Promise.allSettled([one,two]);
    assert.ok(outcomes.every(item=>item.status==='rejected'));
    assert.equal(count,2);
    assert.equal((await AccountManager.read()).accounts.length,1);
    assert.equal((await AccountManager.require('b')).refreshToken,'rotated-b');
});

test('quota for inactive accounts and concurrent project initialization use each account without switching', async () => {
    await setup([account('a',{projectId:''}),account('b',{projectId:''})]);
    const calls: any[]=[];
    fetchMock=async(url,args)=>{
        const who=args.headers.Authorization.endsWith('access-a')?'a':'b';
        calls.push({url,who,body:JSON.parse(args.body)});
        if(url.endsWith('loadCodeAssist'))return Response.json({cloudaicompanionProject:`fresh-${who}`,paidTier:{name:who==='a'?'Pro':'Ultra'}});
        return Response.json({groups:[{displayName:`Quota ${who}`,buckets:[]}]});
    };
    const [a,b]=await Promise.all([AntigravityManager.fetchUserQuotaSummary('a'),AntigravityManager.fetchUserQuotaSummary('b')]);
    assert.equal(a.groups[0].displayName,'Quota a');assert.equal(b.groups[0].displayName,'Quota b');
    assert.equal((await AccountManager.read()).activeAccountId,'a');
    for(const call of calls.filter(item=>item.url.endsWith('retrieveUserQuotaSummary')))assert.equal(call.body.project,`fresh-${call.who}`);
    assert.equal((await AccountManager.require('b')).serviceTier,'Ultra');
});

test('failed refresh and upstream quota errors do not switch accounts or retry on another account', async () => {
    await setup([account('a',{expiresAt:'2000-01-01'}),account('b')]);
    let count=0;fetchMock=async()=>{count++;return Response.json({error:'expired'},{status:401});};
    await assert.rejects(AuthManager.getAccessToken('a'),/HTTP 401/);
    assert.equal(count,1);assert.equal((await AccountManager.read()).activeAccountId,'a');
    await setup();
    for(const status of [400,401,404,429]) {
        count=0;fetchMock=async()=>{count++;return Response.json({error:'upstream'},{status});};
        const result=await AntigravityManager.risuFetchAntigravity('generateContent',{body:{model:'gemini-4-carbon-low'}});
        assert.equal(result.status,status);assert.equal(count,1);assert.equal((await AccountManager.read()).activeAccountId,'a');
    }
});

test('multi-account backup round-trips across branches and malformed account imports leave settings intact', async () => {
    await setup();
    await AccountManager.activate('b');
    const original=JSON.stringify(await AccountManager.read());
    await ModelManager.init();
    assert.equal(await BackupManager.backup(),true);
    const backup=String(values.get('quick_backup'));
    const exported=JSON.parse(backup);
    assert.equal('refresh_token' in exported.data,false);
    assert.equal('quick_backup' in exported.data,false);
    assert.equal(await BackupManager.importBackupFromText(backup),true);
    assert.equal(JSON.stringify(await AccountManager.read()),original);
    for(const accounts of ['{private-malformed',JSON.stringify({version:1,activeAccountId:'missing',accounts:[]})]) {
        assert.equal(await BackupManager.importBackupFromText(JSON.stringify({version:'1.0',data:{accounts,model_config:'bad'}})),false);
        assert.equal(JSON.stringify(await AccountManager.read()),original);
    }
    assert.throws(()=>parseAccountState({version:1,activeAccountId:'a',accounts:[account('a'),account('a')]}));
    for(const id of ['__proto__','constructor','prototype'])assert.throws(()=>parseAccountState({version:1,activeAccountId:id,accounts:[account(id)]}));
    assert.equal(accountsFromBackup({model_config:'{}'}),undefined);
});

test('adding Google accounts verifies identity, deduplicates re-login, and cancellation or bad OAuth state leaves accounts intact', async () => {
    const { popupStore } = await import('../src/ui/popup/store');
    const nextPrompt = () => {
        const next = deferred<any>();
        const unsubscribe = popupStore.subscribe(value => { if(value?.type === 'prompt') next.resolve(value); });
        return next.promise.then(value => { unsubscribe(); return value; });
    };
    const callback = (dialog: any, stateOverride?: string) => {
        const auth = new URL(dialog.message.match(/https:\/\/accounts.google.com\/o\/oauth2\/v2\/auth\?[^\"]+/)[0]);
        assert.equal(auth.searchParams.get('prompt'),'consent select_account');
        assert.equal(auth.searchParams.get('code_challenge_method'),'S256');
        dialog.onConfirm(`http://localhost:3000/oauth2callback?code=fake-auth-code&state=${stateOverride ?? auth.searchParams.get('state')}`);
    };
    await setup([account('a')]);
    let calls=0;
    fetchMock=async(url)=>{
        calls++;
        return url.includes('oauth2.googleapis.com')
            ? Response.json({access_token:'signed-in-b',refresh_token:'signed-in-refresh-b',expires_in:3600})
            : Response.json({id:'b',email:'b@example.test',name:'Second account',picture:''});
    };
    let dialog=nextPrompt();let login=AuthManager.login();callback(await dialog);await login;
    assert.equal((await AccountManager.read()).accounts.length,2);
    assert.equal((await AccountManager.require()).email,'b@example.test');
    dialog=nextPrompt();login=AuthManager.login();callback(await dialog);await login;
    assert.equal((await AccountManager.read()).accounts.length,2);
    const before=JSON.stringify(await AccountManager.read());
    const beforeCalls=calls;
    dialog=nextPrompt();login=AuthManager.login();(await dialog).onCancel();await assert.rejects(login,/cancelled/);
    dialog=nextPrompt();login=AuthManager.login();callback(await dialog,'wrong-state');await assert.rejects(login,/callback/);
    assert.equal(calls,beforeCalls);
    assert.equal(JSON.stringify(await AccountManager.read()),before);
});

test('account status refreshes independently, coalesces requests, and keeps catalogs through quota-only polls', async () => {
    const { AccountMonitor, USAGE_REFRESH_MS, CATALOG_REFRESH_MS } = await import('../src/accounts/monitor');
    let now=1_000_000;let active='a';let fail=false;const calls={quota:0,catalog:0,profile:0,tier:0};
    const summaries=[account('a'),account('b')];
    const monitor=new AccountMonitor({
        list:async()=>({accounts:summaries,activeAccountId:active}),now:()=>now,
        quota:async(id)=>{calls.quota++;if(fail&&id==='a')throw new Error('private upstream error');return {groups:[{displayName:id,buckets:[{window:'weekly',remainingFraction:0.4}]}]};},
        catalog:async(id)=>{calls.catalog++;if(fail&&id==='b')throw new Error('Unavailable');return {models:{[id==='a'?'gemini-4-carbon-low':'gemini-4-hydrogen-low']:{}}};},
        profile:async()=>{calls.profile++;return {name:'Profile',email:'profile@example.test',picture:''};},
        tier:async()=>{calls.tier++;return {};},
    });
    let state:any;const unsubscribe=monitor.subscribe(value=>state=value);
    await Promise.all([monitor.refresh(),monitor.refresh()]);
    assert.equal(calls.quota,2);assert.equal(calls.catalog,2);assert.equal(calls.profile,2);
    assert.deepEqual(state.statuses.a.catalog.requestIds,['gemini-4-carbon-low']);
    assert.deepEqual(state.statuses.b.catalog.requestIds,['gemini-4-hydrogen-low']);
    active='b';await monitor.refresh();assert.equal(state.activeAccountId,'b');assert.equal(calls.quota,2);
    now+=USAGE_REFRESH_MS;fail=true;await monitor.refresh();
    assert.equal(calls.quota,4);assert.equal(calls.catalog,2);
    assert.equal(state.statuses.a.quota[0].displayName,'a');assert.match(state.statuses.a.quotaError,/could not/);
    assert.equal(state.statuses.b.quotaError,undefined);
    now+=CATALOG_REFRESH_MS;await monitor.refresh();assert.equal(calls.catalog,4);assert.equal(calls.profile,2);
    assert.match(state.statuses.b.catalogError,/could not/);
    assert.deepEqual(state.statuses.b.catalog.requestIds,['gemini-4-hydrogen-low']);
    await monitor.refresh(true);assert.equal(calls.quota,8);assert.equal(calls.catalog,6);
    unsubscribe();monitor.stop();
});

test('late account responses cannot restore deleted accounts or overwrite a newly selected account', async () => {
    const { AccountMonitor } = await import('../src/accounts/monitor');
    let active='a';let summaries=[account('a'),account('b')];const gate=deferred<any>();let calls=0;
    const monitor=new AccountMonitor({
        list:async()=>({accounts:[...summaries],activeAccountId:active}),now:()=>1_000_000,
        quota:async(id)=>{calls++;return id==='a'?gate.promise:{groups:[]};},
        catalog:async()=>({models:{}}),profile:async()=>({name:'',email:'',picture:''}),tier:async()=>({}),
    });
    let state:any;const unsubscribe=monitor.subscribe(value=>state=value);
    const pending=monitor.refresh();
    while(calls<2)await new Promise(resolve=>setImmediate(resolve));
    active='b';summaries=[account('b')];await monitor.refresh();
    gate.resolve({groups:[{displayName:'Removed account',buckets:[]}]});await pending;
    assert.equal(state.activeAccountId,'b');assert.deepEqual(state.accounts.map((a:any)=>a.id),['b']);assert.equal(state.statuses.a,undefined);
    unsubscribe();monitor.stop();
});

test('periodic status monitoring starts once and stops its timer on unload', async t => {
    const { AccountMonitor, USAGE_REFRESH_MS } = await import('../src/accounts/monitor');
    t.mock.timers.enable({apis:['setInterval']});
    let now=1_000_000;let calls=0;
    const monitor=new AccountMonitor({
        list:async()=>({accounts:[account('a')],activeAccountId:'a'}),now:()=>now,
        quota:async()=>{calls++;return {groups:[]};},catalog:async()=>({models:{}}),
        profile:async()=>({name:'',email:'',picture:''}),tier:async()=>({}),
    });
    monitor.start();monitor.start();await monitor.refresh();assert.equal(calls,1);
    now+=USAGE_REFRESH_MS;t.mock.timers.tick(USAGE_REFRESH_MS);await monitor.refresh();assert.equal(calls,2);
    monitor.stop();now+=USAGE_REFRESH_MS;t.mock.timers.tick(USAGE_REFRESH_MS);
    await new Promise(resolve=>setImmediate(resolve));assert.equal(calls,2);t.mock.timers.reset();
});

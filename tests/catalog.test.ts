import assert from 'node:assert/strict';
import test from 'node:test';
import { parseModelCatalog, availableModels, availableReasoningLevels, isSelectionAvailable } from '../src/model/catalog';
import { readAccountTier, formatAccountTier } from '../src/accounts/tiers';
import { parseQuotaGroups, limitingFraction, resetLabel, remainingLabel } from '../src/accounts/usage';

test('account catalogs filter exact request IDs and reasoning levels without treating zero quota as denied access', () => {
    const pro = parseModelCatalog({models:{
        'gemini-4-carbon-low':{quotaInfo:{remainingFraction:0}},'gemini-4-carbon-medium':{},
        'gemini-4-carbon-high':{disabled:true},'gemini-4-neon-high-disabled':{},'claude-opus-5-5-high':{},
    }});
    assert.deepEqual(availableModels(pro,false,'gemini-3.8-flash').map(model=>model.id),['gemini-4-carbon','claude-opus-5-5']);
    assert.deepEqual(availableReasoningLevels(pro,'gemini-4-carbon'),['low','medium']);
    assert.equal(isSelectionAvailable(pro,'gemini-4-carbon','low'),true);
    assert.equal(isSelectionAvailable(pro,'gemini-4-carbon','high'),false);
    const free = parseModelCatalog({models:{'gemini-4-hydrogen-low':{}}});
    assert.deepEqual(availableModels(free,false,'gemini-4-carbon').map(model=>model.id),['gemini-4-hydrogen']);
    assert.deepEqual(availableModels(undefined,true,'gemini-4-carbon'),[]);
    assert.deepEqual(availableModels(parseModelCatalog({models:{}}),true,'gemini-4-carbon'),[]);
    assert.throws(()=>parseModelCatalog({error:'not a catalog'}));
});

test('older and unknown saved models are preserved as choices only when the account catalog allows them', () => {
    const catalog = parseModelCatalog({models:{'gemini-4-argon-low':{},'future-model':{}}});
    assert.deepEqual(availableModels(catalog,false,'').map(model=>model.id),[]);
    assert.deepEqual(availableModels(catalog,true,'future-model').map(model=>model.id),['gemini-4-argon','future-model']);
    assert.deepEqual(availableModels(catalog,false,'gemini-4-argon').map(model=>model.id),['gemini-4-argon']);
});

test('paid tier identity is kept separate from display names and allowed/onboarding tiers', () => {
    const info=readAccountTier({paidTier:{id:'g1-pro-tier',name:'Google AI Pro'},currentTier:{id:'free-tier',name:'Free'},allowedTiers:[{id:'g1-ultra-tier',name:'Ultra'}]});
    assert.deepEqual(info,{serviceTier:'Google AI Pro',serviceTierId:'g1-pro-tier'});
    assert.equal(formatAccountTier(info!), 'Google AI Pro');
    assert.equal(formatAccountTier(readAccountTier({paidTier:{id:'g1-ultra-tier'},currentTier:{name:'Free'}})!), 'Google AI Ultra');
    assert.equal(formatAccountTier({serviceTier:'',serviceTierId:'g1-plus-tier'}),'Google AI Plus');
    assert.equal(formatAccountTier({serviceTier:'Enterprise custom plan',serviceTierId:'unknown-business-tier'}),'Enterprise custom plan');
    assert.equal(formatAccountTier({serviceTier:'g1-ultra-lite-tier'}),'g1-ultra-lite-tier');
    assert.equal(formatAccountTier(readAccountTier({currentTier:{id:'free-tier',name:'Antigravity'}})!), 'Free');
    assert.equal(readAccountTier({allowedTiers:[{id:'g1-ultra-tier'}]}),undefined);
});

test('usage distinguishes unknown and exhausted limits, ignores disabled buckets, and uses server reset windows', () => {
    const groups=parseQuotaGroups({groups:[{displayName:'Gemini Models',buckets:[
        {window:'5h',remainingFraction:0,resetTime:'2026-12-03T12:00:00Z'},
        {window:'weekly',remainingFraction:0.8}, {window:'other'}, {window:'disabled',disabled:true,remainingFraction:0},
    ]}]});
    assert.deepEqual(groups[0].buckets.map(bucket=>bucket.window),['weekly','5h','other']);
    assert.equal(limitingFraction(groups[0]),0);
    assert.equal(remainingLabel(groups[0].buckets[2].remainingFraction),'—');
    assert.equal(remainingLabel(groups[0].buckets[1].remainingFraction),'0%');
    assert.equal(resetLabel('2026-12-03T12:00:00Z',Date.parse('2026-12-03T10:30:00Z')),'1h 30m');
    assert.equal(resetLabel('bad date'),'');
    assert.throws(()=>parseQuotaGroups({}));
});


test('Helium exposes only exact allowed levels and keeps exhausted access visible', () => {
    const catalog = parseModelCatalog({ models: {
        'gemini-helium-low': {}, 'gemini-helium-medium': { disabled: true },
        'gemini-helium-high': { quotaInfo: { remainingFraction: 0 } }, 'gemini-helium-xhigh': {},
        'gemini-helium-tiered-high': {},
    } });
    assert.deepEqual(availableModels(catalog, false, '').map(model => model.id), ['gemini-helium']);
    assert.deepEqual(availableReasoningLevels(catalog, 'gemini-helium'), ['low','high','xhigh']);
    assert.equal(isSelectionAvailable(catalog, 'gemini-helium', 'medium'), false);
    assert.equal(isSelectionAvailable(catalog, 'gemini-helium', 'high'), true);
});

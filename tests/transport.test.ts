import assert from 'node:assert/strict';
import test from 'node:test';
import { getGenerationUserAgent } from '../src/antigravity/client';
import { MODELS, getRequestModelId, getReasoningLevels } from '../src/model/list';

test('every selectable Argon reasoning level uses a CLI client for generation', () => {
    for (const level of getReasoningLevels('gemini-4-argon')) {
        assert.match(getGenerationUserAgent(getRequestModelId('gemini-4-argon', level)), /^antigravity\/cli\//);
    }
});

test('other selectable models retain their existing IDE client', () => {
    for (const model of MODELS.filter(model => !['gemini-helium', 'gemini-4-argon', 'gemini-4-hydrogen', 'gemini-4-carbon', 'gemini-4-neon'].includes(model.id))) {
        const levels = getReasoningLevels(model.id);
        for (const level of levels.length ? levels : [undefined]) {
            assert.match(getGenerationUserAgent(getRequestModelId(model.id, level)), /^antigravity\/ide\/2\.5\.5 /);
        }
    }
});

test('unrecognized or missing model IDs do not select Argon transport', () => {
    for (const model of [undefined, null, {}, 'future-model', 'gemini-4-argon-low-extra', 'gemini-4-hydrogen-xhigh-extra', 'gemini-4-carbon-disabled', 'gemini-4-carbon-xhigh', 'gemini-4-neon-xhigh-extra', 'gemini-pro-orchestrator-neon', 'gemini-helium-xhigh-extra', 'gemini-4-helium-high']) {
        assert.match(getGenerationUserAgent(model), /^antigravity\/ide\//);
    }
});

test('all Hydrogen levels use the verified CLI 1.5.8 client', () => {
    for (const level of getReasoningLevels('gemini-4-hydrogen')) {
        assert.match(getGenerationUserAgent(getRequestModelId('gemini-4-hydrogen', level)), /^antigravity\/cli\/1\.5\.8 /);
    }
});

test('all confirmed Carbon IDs use the official CLI 1.5.8 client', () => {
    for (const level of getReasoningLevels('gemini-4-carbon')) {
        assert.match(getGenerationUserAgent(getRequestModelId('gemini-4-carbon', level)), /^antigravity\/cli\/1\.5\.8 /);
    }
});

test('all standalone Neon levels use CLI 1.5.12 without changing other model clients', () => {
    for (const level of getReasoningLevels('gemini-4-neon')) {
        assert.match(getGenerationUserAgent(getRequestModelId('gemini-4-neon', level)), /^antigravity\/cli\/1\.5\.12 /);
    }
});


test('all Helium levels use the verified CLI 1.6.1 client and catalog discovery can see Helium', async () => {
    const { CATALOG_USER_AGENT } = await import('../src/antigravity/client');
    assert.match(CATALOG_USER_AGENT, /^antigravity\/cli\/1\.6\.1 /);
    for (const level of getReasoningLevels('gemini-helium')) {
        assert.match(getGenerationUserAgent(getRequestModelId('gemini-helium', level)), /^antigravity\/cli\/1\.6\.1 /);
    }
});

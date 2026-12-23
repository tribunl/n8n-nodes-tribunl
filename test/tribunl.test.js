'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  createClient,
  deriveIdempotencyKey,
  evaluateOutput,
  getVerdict,
  normalizeTask,
} = require('../src/lib/tribunl');
const { Tribunl } = require('../src/nodes/Tribunl/Tribunl.node');
const { TribunlApi } = require('../src/credentials/TribunlApi.credentials');

const NOW = Date.parse('2026-12-22T12:00:00Z');

function verdictTask({ verdict = 'complete', leaf = '0xleaf', signer = '0xsigner', state = 'completed', appealDeadline = '2026-12-20T00:00:00Z' } = {}) {
  return {
    id: 'task-1',
    status: { state },
    artifacts: [
      { name: 'tribunl-verdict-text', parts: [{ text: `${verdict} summary` }] },
      {
        name: 'tribunl-verdict-data',
        parts: [
          {
            data: {
              verdict,
              leaf,
              tvfSigner: signer,
              receiptUrl: 'https://thetribunl.com/verdicts',
              checklistHash: '0xchecklist',
              appealDeadline,
              evidenceBundle: {
                jobId: 42,
                judgedAt: '2026-12-18T00:00:00Z',
                checks:
                  verdict === 'complete'
                    ? [{ id: 'claims-cited', result: 'pass', detail: 'ok' }]
                    : [{ id: 'claims-cited', result: 'fail', detail: 'unsupported claim' }],
              },
            },
          },
        ],
      },
    ],
  };
}

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  };
}

function mockClient(handler) {
  const calls = [];
  const fetchFn = async (url, options) => {
    calls.push({ url, options });
    return handler(url, options, calls.length);
  };
  return { client: createClient({ fetchFn, apiKey: 'test-key' }), calls };
}

test('complete signed final verdict is releasable', async () => {
  const { client, calls } = mockClient(async (url, options) => {
    if (options.method === 'POST') {
      return jsonResponse({ result: { task: { id: 'task-1', status: { state: 'working' } } } });
    }
    return jsonResponse(verdictTask());
  });
  const out = await evaluateOutput(
    client,
    { brief: 'Write it', deliverable: 'Done', jobType: 'research', jobValueUsd: 100 },
    { nowMs: NOW, sleepFn: async () => {} },
  );
  assert.equal(out.verdict, 'complete');
  assert.equal(out.releasable, true);
  assert.equal(out.state, 'final');
  assert.equal(out.leaf, '0xleaf');
  assert.equal(out.checklistHash, '0xchecklist');
  assert.ok(out.idempotencyKey.startsWith('tribunl-n8n-'));
  assert.equal(calls.length, 2);
  const submit = JSON.parse(calls[0].options.body);
  assert.equal(submit.method, 'SendMessage');
  assert.equal(submit.params.message.messageId, out.idempotencyKey);
});

test('reject is never releasable and carries failed checks', async () => {
  const { client } = mockClient(async (url, options) =>
    options.method === 'POST'
      ? jsonResponse({ result: { task: verdictTask({ verdict: 'reject' }) } })
      : jsonResponse(verdictTask({ verdict: 'reject' })),
  );
  const out = await evaluateOutput(
    client,
    { brief: 'Write it', deliverable: 'Wrong', finality: 'immediate' },
    { nowMs: NOW },
  );
  assert.equal(out.verdict, 'reject');
  assert.equal(out.releasable, false);
  assert.equal(out.reason, 'reject');
  assert.equal(out.failedChecks[0].id, 'claims-cited');
});

test('complete inside appeal window holds as pending-finality', () => {
  const out = normalizeTask(
    verdictTask({ appealDeadline: '2026-12-24T00:00:00Z' }),
    { nowMs: NOW, finality: 'appeal-window' },
  );
  assert.equal(out.verdict, 'complete');
  assert.equal(out.releasable, false);
  assert.equal(out.state, 'pending-finality');
});

test('pending task is not releasable', async () => {
  const { client } = mockClient(async () =>
    jsonResponse({ id: 'task-9', status: { state: 'working' }, artifacts: [] }),
  );
  const out = await getVerdict(client, { taskId: 'task-9', waitForVerdict: false }, { nowMs: NOW });
  assert.equal(out.releasable, false);
  assert.equal(out.state, 'pending');
  assert.equal(out.reason, 'pending');
});

test('unsigned complete is not releasable', () => {
  const out = normalizeTask(verdictTask({ leaf: null, signer: null }), {
    nowMs: NOW,
    finality: 'immediate',
  });
  assert.equal(out.verdict, 'complete');
  assert.equal(out.releasable, false);
  assert.equal(out.reason, 'unsigned-verdict');
  assert.equal(out.signed, false);
});

test('malformed terminal response holds', () => {
  const out = normalizeTask({ id: 'task-2', status: { state: 'completed' }, artifacts: [] }, { nowMs: NOW });
  assert.equal(out.releasable, false);
  assert.equal(out.reason, 'malformed-response');
});

test('HTTP error fails closed by default and throws when failClosed is false', async () => {
  const { client } = mockClient(async () => jsonResponse({ message: 'nope' }, 500));
  const out = await evaluateOutput(client, { brief: 'B', deliverable: 'D' }, { nowMs: NOW });
  assert.equal(out.releasable, false);
  assert.equal(out.state, 'held');
  assert.match(out.detail, /nope/);
  await assert.rejects(
    evaluateOutput(client, { brief: 'B', deliverable: 'D', failClosed: false }, { nowMs: NOW }),
    /nope/,
  );
});

test('idempotency derivation is stable and input-sensitive', () => {
  const a = deriveIdempotencyKey({ brief: 'B', deliverable: 'D', checklistId: 'core-research' });
  const b = deriveIdempotencyKey({ brief: 'B', deliverable: 'D', checklistId: 'core-research' });
  const c = deriveIdempotencyKey({ brief: 'B', deliverable: 'D2', checklistId: 'core-research' });
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test('poll completes after pending states', async () => {
  let polls = 0;
  const { client } = mockClient(async () => {
    polls += 1;
    return polls < 3
      ? jsonResponse({ id: 'task-1', status: { state: 'working' }, artifacts: [] })
      : jsonResponse(verdictTask());
  });
  const out = await getVerdict(
    client,
    { taskId: 'task-1', waitForVerdict: true, pollTimeoutSeconds: 30, pollIntervalSeconds: 1 },
    { nowMs: NOW, sleepFn: async () => {} },
  );
  assert.equal(out.releasable, true);
  assert.equal(polls, 3);
});

test('poll timeout holds', async () => {
  const { client } = mockClient(async () =>
    jsonResponse({ id: 'task-1', status: { state: 'working' }, artifacts: [] }),
  );
  const out = await getVerdict(
    client,
    { taskId: 'task-1', waitForVerdict: true, pollTimeoutSeconds: 0, pollIntervalSeconds: 1 },
    { nowMs: NOW, sleepFn: async () => {} },
  );
  assert.equal(out.releasable, false);
  assert.equal(out.reason, 'timeout');
});

test('precedent and reputation use free read endpoints', async () => {
  const { client, calls } = mockClient(async (url) =>
    url.includes('/precedent')
      ? jsonResponse({ denominator: { matched: 1 }, results: [{ outcome: 'reject' }] })
      : jsonResponse({ alias: 'vault-007', complete: 4, total: 6 }),
  );
  const precedent = await client.precedent({ rubric: 'core-research', check: 'claims-cited' });
  assert.equal(precedent.results.length, 1);
  assert.match(calls[0].url, /\/precedent\?/);
  assert.match(calls[0].url, /outcome=reject/);
  const reputation = await client.reputation('vault-007');
  assert.equal(reputation.alias, 'vault-007');
  assert.match(calls[1].url, /\/reputation\/vault-007$/);
});

test('node description and credential shape are valid staging metadata', () => {
  const node = new Tribunl();
  assert.equal(node.description.name, 'tribunl');
  assert.equal(node.description.credentials[0].name, 'tribunlApi');
  const operations = node.description.properties.find((p) => p.name === 'operation');
  assert.deepEqual(
    operations.options.map((o) => o.value),
    ['evaluate', 'getVerdict', 'precedent', 'reputation'],
  );
  const credential = new TribunlApi();
  const apiKey = credential.properties.find((p) => p.name === 'apiKey');
  assert.equal(apiKey.typeOptions.password, true);
  const baseUrl = credential.properties.find((p) => p.name === 'baseUrl');
  assert.equal(baseUrl.default, 'https://a2a.thetribunl.com');
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'n8n-nodes-tribunl');
  assert.ok(pkg.keywords.includes('n8n-community-node-package'));
  assert.equal(pkg.n8n.n8nNodesApiVersion, 1);
  assert.ok(fs.existsSync(path.join(__dirname, '..', pkg.n8n.nodes[0])));
  assert.ok(fs.existsSync(path.join(__dirname, '..', pkg.n8n.credentials[0])));
});

test('node execute returns branching signal with mocked fetch', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) =>
    options.method === 'POST'
      ? jsonResponse({ result: { task: verdictTask({ appealDeadline: '2020-01-01T00:00:00Z' }) } })
      : jsonResponse(verdictTask({ appealDeadline: '2020-01-01T00:00:00Z' }));
  try {
    const node = new Tribunl();
    const params = {
      operation: 'evaluate',
      brief: 'Write it',
      deliverable: 'Done',
      jobType: 'research',
      rubric: '',
      jobValueUsd: 100,
      agreementId: 'agreement-1',
      idempotencyKey: '',
      finality: 'immediate',
      appealWaived: false,
      waitForVerdict: true,
      pollTimeoutSeconds: 30,
      pollIntervalSeconds: 1,
      failClosed: true,
      includeRaw: false,
    };
    const context = {
      getInputData: () => [{ json: {} }],
      getCredentials: async () => ({ apiKey: 'test-key', baseUrl: 'https://a2a.thetribunl.com' }),
      getNodeParameter: (name) => params[name],
    };
    const [items] = await node.execute.call(context);
    assert.equal(items.length, 1);
    assert.equal(items[0].json.verdict, 'complete');
    assert.equal(items[0].json.releasable, true);
    assert.equal(items[0].json.agreementId, 'agreement-1');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

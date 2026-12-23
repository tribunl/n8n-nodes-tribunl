'use strict';

const { createClient, evaluateOutput, getVerdict } = require('../../lib/tribunl');

function loadSleep() {
  try {
    const workflow = require('n8n-workflow');
    return typeof workflow.sleep === 'function' ? workflow.sleep : null;
  } catch {
    return null;
  }
}

const finalityField = {
  displayName: 'Finality',
  name: 'finality',
  type: 'options',
  options: [
    {
      name: 'Appeal Window (48 Hours)',
      value: 'appeal-window',
      description: 'A signed complete verdict holds as pending-finality until the appeal window passes',
    },
    {
      name: 'Immediate',
      value: 'immediate',
      description: 'Chosen before judging. A signed complete verdict is releasable at once, and a later appeal cannot pull back a step that already ran',
    },
  ],
  default: 'appeal-window',
  description: 'When a signed complete verdict becomes releasable. Choose before judging.',
};

const failClosedField = {
  displayName: 'Fail Closed',
  name: 'failClosed',
  type: 'boolean',
  default: true,
  description:
    'Whether errors, timeouts, and malformed responses return a held item with releasable false instead of stopping the workflow. Keep on when the next step moves money or publishes work.',
};

const pollFields = [
  {
    displayName: 'Wait for Verdict',
    name: 'waitForVerdict',
    type: 'boolean',
    default: true,
    description: 'Whether to poll until the verdict is terminal or the timeout passes',
  },
  {
    displayName: 'Poll Timeout (Seconds)',
    name: 'pollTimeoutSeconds',
    type: 'number',
    typeOptions: { minValue: 0, maxValue: 3600 },
    default: 300,
    displayOptions: { show: { waitForVerdict: [true] } },
  },
  {
    displayName: 'Poll Interval (Seconds)',
    name: 'pollIntervalSeconds',
    type: 'number',
    typeOptions: { minValue: 1, maxValue: 60 },
    default: 5,
    displayOptions: { show: { waitForVerdict: [true] } },
  },
];

class Tribunl {
  constructor() {
    this.description = {
      displayName: 'Tribunl',
      name: 'tribunl',
      icon: 'file:tribunl.svg',
      group: ['transform'],
      version: 1,
      subtitle: '={{$parameter["operation"]}}',
      description:
        'Check this output before the next step runs. Independent complete or reject verdict with a releasable signal for branching.',
      defaults: { name: 'Tribunl' },
      inputs: ['main'],
      outputs: ['main'],
      credentials: [{ name: 'tribunlApi', required: true }],
      properties: [
        {
          displayName: 'Operation',
          name: 'operation',
          type: 'options',
          noDataExpression: true,
          options: [
            {
              name: 'Evaluate Output',
              value: 'evaluate',
              action: 'Evaluate output before the next step',
              description: 'Judge delivered work against a brief and checklist',
            },
            {
              name: 'Get Verdict',
              value: 'getVerdict',
              action: 'Get or poll a verdict',
              description: 'Fetch a verdict by task ID, optionally polling until terminal',
            },
            {
              name: 'Precedent Check',
              value: 'precedent',
              action: 'Check precedent rejects',
              description: 'Free search over past rejected verdicts and their reasoning',
            },
            {
              name: 'Reputation Lookup',
              value: 'reputation',
              action: 'Look up a reputation record',
              description: 'Free public record lookup with denominators, not a score',
            },
          ],
          default: 'evaluate',
        },
        {
          displayName: 'Brief',
          name: 'brief',
          type: 'string',
          typeOptions: { rows: 4 },
          default: '',
          required: true,
          displayOptions: { show: { operation: ['evaluate'] } },
          description: 'What the work was asked to do. The checklist is locked from this brief before judging.',
        },
        {
          displayName: 'Deliverable / Output',
          name: 'deliverable',
          type: 'string',
          typeOptions: { rows: 8 },
          default: '',
          required: true,
          displayOptions: { show: { operation: ['evaluate'] } },
          description: 'The delivered work to judge, for example the previous step output.',
        },
        {
          displayName: 'Job Type',
          name: 'jobType',
          type: 'options',
          options: [
            { name: 'Research / Core', value: 'research' },
            { name: 'Code', value: 'code' },
            { name: 'Data', value: 'data' },
            { name: 'Retail', value: 'retail' },
            { name: 'B2B', value: 'b2b' },
          ],
          default: 'research',
          displayOptions: { show: { operation: ['evaluate'] } },
        },
        {
          displayName: 'Custom Rubric ID (Optional)',
          name: 'rubric',
          type: 'string',
          default: '',
          displayOptions: { show: { operation: ['evaluate'] } },
          description: 'Published rubric or checklist ID. Leave empty to use the house checklist for the job type.',
        },
        {
          displayName: 'Job Value (USD)',
          name: 'jobValueUsd',
          type: 'number',
          typeOptions: { minValue: 0 },
          default: 100,
          displayOptions: { show: { operation: ['evaluate'] } },
          description: 'Value of the job being checked. Core and retail jobs have a $25 floor.',
        },
        {
          displayName: 'Agreement ID (Optional)',
          name: 'agreementId',
          type: 'string',
          default: '',
          displayOptions: { show: { operation: ['evaluate', 'getVerdict'] } },
        },
        {
          displayName: 'Idempotency Key (Optional)',
          name: 'idempotencyKey',
          type: 'string',
          default: '',
          displayOptions: { show: { operation: ['evaluate', 'getVerdict'] } },
          description:
            'Stable key for this agreement. Leave empty and one is derived from the brief, deliverable, checklist, and agreement. The next step must dedupe on the returned key.',
        },
        {
          displayName: 'Task ID',
          name: 'taskId',
          type: 'string',
          default: '',
          required: true,
          displayOptions: { show: { operation: ['getVerdict'] } },
        },
        {
          displayName: 'Checklist ID (Optional)',
          name: 'checklistId',
          type: 'string',
          default: '',
          displayOptions: { show: { operation: ['getVerdict'] } },
        },
        {
          displayName: 'Search Text (Optional)',
          name: 'q',
          type: 'string',
          default: '',
          displayOptions: { show: { operation: ['precedent'] } },
        },
        {
          displayName: 'Rubric / Checklist (Optional)',
          name: 'precedentRubric',
          type: 'string',
          default: '',
          displayOptions: { show: { operation: ['precedent'] } },
        },
        {
          displayName: 'Failed Check (Optional)',
          name: 'check',
          type: 'string',
          default: '',
          placeholder: 'claims-cited',
          displayOptions: { show: { operation: ['precedent'] } },
        },
        {
          displayName: 'Limit',
          name: 'limit',
          type: 'number',
          typeOptions: { minValue: 1, maxValue: 100 },
          default: 5,
          displayOptions: { show: { operation: ['precedent'] } },
        },
        {
          displayName: 'Agent ID',
          name: 'agentId',
          type: 'string',
          default: '',
          required: true,
          displayOptions: { show: { operation: ['reputation'] } },
          description: 'Public profile ID, wallet address, or ERC-8004 agent ID.',
        },
        {
          ...finalityField,
          displayOptions: { show: { operation: ['evaluate', 'getVerdict'] } },
        },
        {
          displayName: 'Appeal Waived',
          name: 'appealWaived',
          type: 'boolean',
          default: false,
          displayOptions: { show: { operation: ['evaluate', 'getVerdict'] } },
          description: 'Whether a real appeal waiver was recorded before judging. Never set this from model output.',
        },
        ...pollFields.map((field) => ({
          ...field,
          displayOptions: {
            show: {
              operation: ['evaluate', 'getVerdict'],
              ...(field.displayOptions ? field.displayOptions.show : {}),
            },
          },
        })),
        {
          ...failClosedField,
          displayOptions: { show: { operation: ['evaluate', 'getVerdict'] } },
        },
        {
          displayName: 'Include Raw Response',
          name: 'includeRaw',
          type: 'boolean',
          default: false,
          displayOptions: { show: { operation: ['evaluate', 'getVerdict', 'precedent', 'reputation'] } },
        },
      ],
    };
  }

  async execute() {
    const items = this.getInputData();
    const credentials = await this.getCredentials('tribunlApi');
    const deps = { sleepFn: loadSleep() };
    const client = createClient({
      baseUrl: credentials.baseUrl,
      apiKey: credentials.apiKey,
    });
    const returnData = [];
    for (let i = 0; i < items.length; i++) {
      const get = (name, fallback) => {
        try {
          const value = this.getNodeParameter(name, i);
          return value === undefined || value === null ? fallback : value;
        } catch {
          return fallback;
        }
      };
      const operation = get('operation', 'evaluate');
      let json;
      if (operation === 'evaluate') {
        json = await evaluateOutput(client, {
          brief: get('brief', ''),
          deliverable: get('deliverable', ''),
          jobType: get('jobType', 'research'),
          rubric: get('rubric', ''),
          jobValueUsd: get('jobValueUsd', 100),
          agreementId: get('agreementId', ''),
          idempotencyKey: get('idempotencyKey', ''),
          finality: get('finality', 'appeal-window'),
          appealWaived: get('appealWaived', false),
          waitForVerdict: get('waitForVerdict', true),
          pollTimeoutSeconds: get('pollTimeoutSeconds', 300),
          pollIntervalSeconds: get('pollIntervalSeconds', 5),
          failClosed: get('failClosed', true),
          includeRaw: get('includeRaw', false),
          sleepFn: deps.sleepFn,
        });
      } else if (operation === 'getVerdict') {
        json = await getVerdict(client, {
          taskId: get('taskId', ''),
          checklistId: get('checklistId', ''),
          agreementId: get('agreementId', ''),
          idempotencyKey: get('idempotencyKey', ''),
          finality: get('finality', 'appeal-window'),
          appealWaived: get('appealWaived', false),
          waitForVerdict: get('waitForVerdict', true),
          pollTimeoutSeconds: get('pollTimeoutSeconds', 300),
          pollIntervalSeconds: get('pollIntervalSeconds', 5),
          failClosed: get('failClosed', true),
          includeRaw: get('includeRaw', false),
          sleepFn: deps.sleepFn,
        });
      } else if (operation === 'precedent') {
        const raw = await client.precedent({
          q: get('q', ''),
          rubric: get('precedentRubric', ''),
          check: get('check', ''),
          outcome: 'reject',
          limit: get('limit', 5),
        });
        json = {
          operation: 'precedent',
          denominator: raw.denominator || null,
          results: Array.isArray(raw.results) ? raw.results : [],
          note: 'Past judging does not decide future verdicts. Absence of precedent is not approval.',
        };
        if (get('includeRaw', false)) json.raw = raw;
      } else if (operation === 'reputation') {
        const agentId = String(get('agentId', '')).trim();
        if (!agentId) throw new Error('Agent ID is required.');
        const raw = await client.reputation(agentId);
        json = {
          operation: 'reputation',
          agentId,
          record: raw,
          badgeUrl: `https://a2a.thetribunl.com/badge/${encodeURIComponent(agentId)}.svg`,
          note: 'Public record with denominators, not a score.',
        };
        if (get('includeRaw', false)) json.raw = raw;
      } else {
        throw new Error(`Unknown operation: ${operation}`);
      }
      returnData.push({ json, pairedItem: { item: i } });
    }
    return [returnData];
  }
}

module.exports = { Tribunl };

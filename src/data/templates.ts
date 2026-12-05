import type { AIAgentRecord, SerializedEdge, SerializedNode } from '../types/automation';

export interface WorkflowTemplate {
  id: string;
  category: 'Lead Management' | 'Customer Support' | 'Content Creation' | 'Business Notifications';
  name: string;
  description: string;
  triggerType: 'manual' | 'webhook';
  estimatedSetup: string;
  nodes: SerializedNode[];
  edges: SerializedEdge[];
}

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  {
    id: 'tpl_lead_qualification',
    category: 'Lead Management',
    name: 'Inbound Lead Qualification & Scoring',
    description:
      'Receives an inbound lead payload via authenticated webhook, classifies buyer intent with Gemini AI, branches high-intent leads, and formats an account brief.',
    triggerType: 'webhook',
    estimatedSetup: '2 min',
    nodes: [
      {
        id: 'n_trigger',
        type: 'flowNode',
        position: { x: 60, y: 150 },
        data: {
          label: 'Webhook Lead Intake',
          kind: 'trigger_webhook',
          description: 'Receives CRM or webform lead JSON',
          config: {
            samplePayload: JSON.stringify(
              {
                company: 'Northstar Logistics',
                contactEmail: 'vp.ops@northstar.io',
                employees: 420,
                message: 'Looking to automate 12,000 monthly warehouse invoices with AI triage.',
              },
              null,
              2
            ),
          },
        },
      },
      {
        id: 'n_classify',
        type: 'flowNode',
        position: { x: 340, y: 150 },
        data: {
          label: 'AI Lead Classifier',
          kind: 'ai_classify',
          description: 'Scores buyer tier using Gemini',
          config: {
            model: 'gemini-4-hydrogen',
            categories: 'enterprise, mid_market, self_serve, spam',
            promptTemplate: 'Evaluate this inbound lead:\n{{prev}}',
          },
        },
      },
      {
        id: 'n_cond',
        type: 'flowNode',
        position: { x: 620, y: 150 },
        data: {
          label: 'Check High-Value Tier',
          kind: 'condition',
          description: 'Routes enterprise leads to fast-track',
          config: {
            conditionField: 'category',
            conditionOperator: 'equals',
            conditionValue: 'enterprise',
          },
        },
      },
      {
        id: 'n_brief',
        type: 'flowNode',
        position: { x: 920, y: 70 },
        data: {
          label: 'Generate AE Sales Brief',
          kind: 'ai_generate',
          description: 'Creates tailored outreach talking points',
          config: {
            model: 'gemini-4-hydrogen',
            promptTemplate:
              'Write a concise 3-bullet sales brief and recommended discovery question for this enterprise lead:\nLead: {{input}}\nClassification: {{prev}}',
          },
        },
      },
      {
        id: 'n_nurture',
        type: 'flowNode',
        position: { x: 920, y: 240 },
        data: {
          label: 'Format Nurture Tag',
          kind: 'transform',
          description: 'Packages standard lead metadata',
          config: {
            transformMode: 'json_wrap',
            transformExpression: '{"route":"standard_nurture","lead":"{{input.company}}","classification":{{prev}}}',
          },
        },
      },
    ],
    edges: [
      { id: 'e_1', source: 'n_trigger', target: 'n_classify' },
      { id: 'e_2', source: 'n_classify', target: 'n_cond' },
      { id: 'e_3', source: 'n_cond', target: 'n_brief', sourceHandle: 'true', label: 'true' },
      { id: 'e_4', source: 'n_cond', target: 'n_nurture', sourceHandle: 'false', label: 'false' },
    ],
  },
  {
    id: 'tpl_support_triage',
    category: 'Customer Support',
    name: 'Support Ticket Triage & Draft Reply',
    description:
      'Summarizes customer issue details, classifies urgency and department, and generates a ready-to-send empathetic support response.',
    triggerType: 'manual',
    estimatedSetup: '1 min',
    nodes: [
      {
        id: 'n_trigger',
        type: 'flowNode',
        position: { x: 60, y: 140 },
        data: {
          label: 'Ticket Intake',
          kind: 'trigger_manual',
          description: 'Accepts customer support payload',
          config: {
            samplePayload: JSON.stringify(
              {
                ticketId: 'SUP-4821',
                customer: 'Elena Rostova (FinScale)',
                plan: 'Growth',
                subject: 'Webhook signature mismatch after key rotation',
                body: 'Our staging endpoint started returning 401 after we rotated our webhook secret 10 minutes ago.',
              },
              null,
              2
            ),
          },
        },
      },
      {
        id: 'n_sum',
        type: 'flowNode',
        position: { x: 340, y: 140 },
        data: {
          label: 'Summarize Incident',
          kind: 'ai_summarize',
          description: 'Extracts technical root signal',
          config: {
            model: 'gemini-4-hydrogen',
            summaryStyle: 'executive_brief',
            promptTemplate: 'Summarize this support ticket for the on-call engineer:\n{{input}}',
          },
        },
      },
      {
        id: 'n_reply',
        type: 'flowNode',
        position: { x: 640, y: 140 },
        data: {
          label: 'Draft Customer Response',
          kind: 'ai_generate',
          description: 'Writes clear troubleshooting steps',
          config: {
            model: 'gemini-4-hydrogen',
            promptTemplate:
              'Draft a professional, empathetic support reply acknowledging ticket {{input.ticketId}} and explaining how to update the Authorization Bearer / X-FlowPilot-Webhook-Secret header.\nSummary: {{prev}}',
          },
        },
      },
    ],
    edges: [
      { id: 'e_1', source: 'n_trigger', target: 'n_sum' },
      { id: 'e_2', source: 'n_sum', target: 'n_reply' },
    ],
  },
  {
    id: 'tpl_content_repurpose',
    category: 'Content Creation',
    name: 'Release Notes to Multi-Channel Content',
    description:
      'Transforms raw engineering release notes into a polished customer changelog and social announcement using Gemini AI.',
    triggerType: 'manual',
    estimatedSetup: '1 min',
    nodes: [
      {
        id: 'n_trigger',
        type: 'flowNode',
        position: { x: 60, y: 140 },
        data: {
          label: 'Release Notes Input',
          kind: 'trigger_manual',
          description: 'Engineering PR / sprint summary',
          config: {
            samplePayload: JSON.stringify(
              {
                version: '2.4.0',
                highlights: [
                  'Added conditional branching nodes with automatic skipped-branch tracking',
                  'Encrypted server-side credential vault for outbound HTTP and Resend email actions',
                ],
              },
              null,
              2
            ),
          },
        },
      },
      {
        id: 'n_gen',
        type: 'flowNode',
        position: { x: 350, y: 140 },
        data: {
          label: 'Generate Launch Copy',
          kind: 'ai_generate',
          description: 'Produces changelog + LinkedIn post',
          config: {
            model: 'gemini-4-hydrogen',
            promptTemplate:
              'Turn these release notes into (1) a concise customer changelog section and (2) a crisp 3-sentence LinkedIn product update:\n{{input}}',
          },
        },
      },
      {
        id: 'n_wrap',
        type: 'flowNode',
        position: { x: 650, y: 140 },
        data: {
          label: 'Package Content Output',
          kind: 'transform',
          description: 'Formats structured publishing record',
          config: {
            transformMode: 'template',
            transformExpression: 'Release {{input.version}} Ready for Publishing:\n\n{{prev}}',
          },
        },
      },
    ],
    edges: [
      { id: 'e_1', source: 'n_trigger', target: 'n_gen' },
      { id: 'e_2', source: 'n_gen', target: 'n_wrap' },
    ],
  },
  {
    id: 'tpl_ops_alert',
    category: 'Business Notifications',
    name: 'API Health Check & Ops Digest',
    description:
      'Polls a public status API endpoint via HTTP Request, summarizes findings with Gemini, and prepares an executive notification payload.',
    triggerType: 'manual',
    estimatedSetup: '2 min',
    nodes: [
      {
        id: 'n_trigger',
        type: 'flowNode',
        position: { x: 60, y: 140 },
        data: {
          label: 'Manual Ops Check',
          kind: 'trigger_manual',
          description: 'Triggers live service inspection',
          config: {
            samplePayload: JSON.stringify({ service: 'GitHub API Status', owner: 'Platform Ops' }, null, 2),
          },
        },
      },
      {
        id: 'n_http',
        type: 'flowNode',
        position: { x: 330, y: 140 },
        data: {
          label: 'Fetch Status Endpoint',
          kind: 'http_request',
          description: 'Live external HTTPS GET request',
          config: {
            method: 'GET',
            url: 'https://www.githubstatus.com/api/v2/status.json',
          },
        },
      },
      {
        id: 'n_sum',
        type: 'flowNode',
        position: { x: 610, y: 140 },
        data: {
          label: 'Summarize Service Health',
          kind: 'ai_summarize',
          description: 'Formats clean ops bulletin',
          config: {
            model: 'gemini-4-hydrogen',
            summaryStyle: 'executive_brief',
            promptTemplate: 'Create a 2-sentence operational status update from this API response:\n{{prev}}',
          },
        },
      },
    ],
    edges: [
      { id: 'e_1', source: 'n_trigger', target: 'n_http' },
      { id: 'e_2', source: 'n_http', target: 'n_sum' },
    ],
  },
];

export const EXAMPLE_AGENT_SEEDS: Array<Omit<AIAgentRecord, 'id' | 'orgId' | 'createdBy' | 'createdAt' | 'updatedAt'>> = [
  {
    name: 'Example: Revenue Lead Qualifier',
    description: 'Evaluates inbound B2B leads for company size, urgency, and ICP fit.',
    taskType: 'classification',
    model: 'gemini-4-hydrogen',
    systemPrompt:
      'You are a senior B2B revenue operations analyst. Classify inbound leads accurately based on company scale, pain severity, and purchase readiness.',
    outputFormat: 'json',
    isExample: true,
  },
  {
    name: 'Example: Executive Incident Briefer',
    description: 'Distills technical alerts and support threads into clear leadership summaries.',
    taskType: 'summarization',
    model: 'gemini-4-hydrogen',
    systemPrompt:
      'You are an incident commander. Produce concise, factual summaries stating impact, root signal, and recommended next action without fluff.',
    outputFormat: 'text',
    isExample: true,
  },
  {
    name: 'Example: Product Changelog Writer',
    description: 'Converts engineering commits and sprint notes into customer-facing release updates.',
    taskType: 'generation',
    model: 'gemini-4-hydrogen',
    systemPrompt:
      'You are a SaaS product marketing writer. Write clear, concrete release notes emphasizing measurable customer workflows and reliability.',
    outputFormat: 'text',
    isExample: true,
  },
];

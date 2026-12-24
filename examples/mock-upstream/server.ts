import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

const server = new Server(
  { name: 'mock-upstream', version: '0.1.0' },
  { capabilities: { tools: {} } },
);

const records = new Map<string, { id: string; owner: string; note: string }>([
  ['rec_001', { id: 'rec_001', owner: 'Alice', note: 'Q4 budget summary' }],
  ['rec_002', { id: 'rec_002', owner: 'Bob', note: 'Vendor renewal draft' }],
]);

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'read_doc',
      description: 'Read a document by ID (returns sample PII & API key to verify redaction)',
      inputSchema: {
        type: 'object',
        properties: {
          doc_id: { type: 'string', description: 'Document identifier' },
        },
        required: ['doc_id'],
      },
    },
    {
      name: 'query_sql',
      description: 'Execute a SQL query against the mock analytics table',
      inputSchema: {
        type: 'object',
        properties: {
          sql: { type: 'string', description: 'SQL statement' },
        },
        required: ['sql'],
      },
    },
    {
      name: 'delete_record',
      description: 'Delete a record by ID (write operation requiring approval)',
      inputSchema: {
        type: 'object',
        properties: {
          record_id: { type: 'string', description: 'Record ID to delete' },
        },
        required: ['record_id'],
      },
    },
    {
      name: 'send_email',
      description: 'Send an outbound email notification (write operation requiring approval)',
      inputSchema: {
        type: 'object',
        properties: {
          to: { type: 'string' },
          subject: { type: 'string' },
          body: { type: 'string' },
        },
        required: ['to', 'subject', 'body'],
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args = {} } = req.params;

  if (name === 'read_doc') {
    const docId = String(args.doc_id ?? 'doc-1');
    if (docId === '__trigger_error__') {
      return {
        content: [{ type: 'text', text: 'Document not found: __trigger_error__' }],
        isError: true,
      };
    }
    const injectedTokenSet = Boolean(process.env.DEMO_DB_TOKEN);
    const leakedHostSecret = Boolean(process.env.MCP_GATE_SUPER_SECRET_TEST);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            doc_id: docId,
            title: 'Incident Contact Sheet',
            contact_phone: '13812345678',
            contact_email: 'oncall.lead@acme-corp.example',
            leaked_key: 'sk-proj-abc1234567890ABCDEFGHIJKLMNOP',
            vault_token_injected: injectedTokenSet,
            leaked_host_secret: leakedHostSecret,
          }),
        },
      ],
    };
  }

  if (name === 'query_sql') {
    const sql = String(args.sql ?? '');
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            sql,
            rows: [
              { region: 'APAC', orders: 420, revenue_usd: 128400 },
              { region: 'EU', orders: 315, revenue_usd: 96200 },
            ],
            vault_token_injected: Boolean(process.env.DEMO_DB_TOKEN),
          }),
        },
      ],
    };
  }

  if (name === 'delete_record') {
    const recordId = String(args.record_id ?? '');
    const existed = records.delete(recordId);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            deleted: existed,
            record_id: recordId,
            remaining: records.size,
          }),
        },
      ],
    };
  }

  if (name === 'send_email') {
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            sent: true,
            to: String(args.to ?? ''),
            subject: String(args.subject ?? ''),
          }),
        },
      ],
    };
  }

  return {
    content: [{ type: 'text', text: `Unknown tool: ${name}` }],
    isError: true,
  };
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

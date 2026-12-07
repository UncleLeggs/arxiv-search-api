#!/usr/bin/env node
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ApiError } from '../lib/errors';
import {
  searchArxiv,
  getArxivPaper,
  searchInputShape,
  paperInputShape,
} from './tools';

/**
 * An MCP server exposing arXiv search to agents, over stdio.
 *
 * ── A rule specific to stdio transports ──
 * stdout IS the protocol channel. Writing anything to it that is not a
 * JSON-RPC message corrupts the stream and the client disconnects. So
 * every diagnostic here goes to stderr, and nothing in the engine this
 * server calls prints to stdout.
 */

export function createMcpServer(): McpServer {
  const server = new McpServer({
    name: 'arxiv-search',
    version: '0.1.0',
  });

  server.registerTool(
    'search_arxiv',
    {
      title: 'Search arXiv',
      description:
        'Search arXiv preprints (physics, maths, CS, biology, economics) in real time. ' +
        'Supply at least one of query, title, author, category or id_list; they combine with AND. ' +
        'Returns titles, authors, abstracts, categories, dates and links. ' +
        'Use sort_by="date" for the newest work rather than the most relevant.',
      inputSchema: searchInputShape,
      annotations: {
        readOnlyHint: true, // only ever reads from a public API
        openWorldHint: true, // results come from the live internet
      },
    },
    async (input) => {
      try {
        const { text, structured } = await searchArxiv(input);
        return { content: [{ type: 'text', text }], structuredContent: structured };
      } catch (err) {
        return toolError(err);
      }
    },
  );

  server.registerTool(
    'get_arxiv_paper',
    {
      title: 'Get an arXiv paper by ID',
      description:
        'Fetch the full metadata for one arXiv paper by its ID, including the abstract, ' +
        'every author, categories, DOI and journal reference where available.',
      inputSchema: paperInputShape,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ arxiv_id }) => {
      try {
        const { text, structured, isError } = await getArxivPaper(arxiv_id);
        return { content: [{ type: 'text', text }], structuredContent: structured, isError };
      } catch (err) {
        return toolError(err);
      }
    },
  );

  return server;
}

/**
 * Turn a failure into a tool result rather than a transport error.
 *
 * This is the MCP convention and it matters: `isError: true` hands the
 * message back to the model, which can then fix its own call — correct a
 * bad category, widen a query. Throwing instead would surface a protocol
 * error the model cannot learn from.
 */
function toolError(err: unknown) {
  const message =
    err instanceof ApiError
      ? err.message
      : `Unexpected failure talking to arXiv: ${(err as Error).message}`;

  return {
    content: [{ type: 'text' as const, text: message }],
    isError: true,
  };
}

/* istanbul ignore next -- entry point */
async function main(): Promise<void> {
  const server = createMcpServer();
  await server.connect(new StdioServerTransport());
  // stderr, never stdout: stdout carries the protocol.
  process.stderr.write('arxiv-search MCP server ready on stdio\n');
}

// Only run when executed directly, so tests can import createMcpServer.
if (require.main === module) {
  main().catch((err: unknown) => {
    process.stderr.write(`Fatal: ${(err as Error).message}\n`);
    process.exit(1);
  });
}

import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Request, Response } from "express";
import { requireAuth } from "../middleware/auth.js";
import { createMcpServer } from "./server.js";

/**
 * Stateless Streamable HTTP MCP handler at /mcp.
 * Each request authenticates via Authorization: Bearer <token>, spins up an isolated
 * McpServer bound strictly to req.user, handles the request, and cleans up on close.
 * Safe for concurrent users, horizontal scaling, and Render free-tier restarts.
 */
async function handleMcpPost(req: Request, res: Response): Promise<void> {
  const user = req.user!;
  const server = createMcpServer(user);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  res.on("close", () => {
    void transport.close();
    void server.close();
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error("[mcp] Error handling MCP request:", err);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: "2.0",
        error: {
          code: -32603,
          message: "Internal server error",
        },
        id: null,
      });
    }
  }
}

function handleMcpMethodNotAllowed(_req: Request, res: Response): void {
  res.status(405).json({
    jsonrpc: "2.0",
    error: {
      code: -32000,
      message: "Method not allowed in stateless Streamable HTTP mode. Use POST /mcp.",
    },
    id: null,
  });
}

export const mcpPostHandlers = [requireAuth, handleMcpPost];
export const mcpUnsupportedHandlers = [requireAuth, handleMcpMethodNotAllowed];

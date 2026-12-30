import type { NextFunction, Request, Response } from "express";

import type { AuthenticatedSessionContext } from "../../core/auth/index.ts";
import type { McpRegistry } from "../mcp/index.ts";

type AuthedRequest = Request & { tejauraSession?: AuthenticatedSessionContext };

export interface McpRouteDependencies {
  app: import("express").Express;
  requireOwnerAuth: (
    permission: "governance:read" | "governance:write",
  ) => (req: AuthedRequest, res: Response, next: NextFunction) => void;
  registry: McpRegistry;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length >= min && trimmed.length <= max ? trimmed : null;
}

function sendError(res: Response, status: number, code: string, error: string): void {
  res.status(status).json({ ok: false, code, error });
}

export function registerMcpRoutes(deps: McpRouteDependencies): void {
  const { app, requireOwnerAuth, registry } = deps;

  app.get(
    "/api/mcp/servers",
    requireOwnerAuth("governance:read"),
    (req: AuthedRequest, res: Response) => {
      res.json({ ok: true, data: { servers: registry.list(req.tejauraSession!.owner_id) } });
    },
  );

  app.post(
    "/api/mcp/servers",
    requireOwnerAuth("governance:write"),
    async (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        sendError(res, 400, "INVALID_BODY", "JSON object required.");
        return;
      }
      const name = text(req.body.name, 2, 80);
      const url = text(req.body.url, 8, 2_000);
      const authKey =
        req.body.auth_secret_key === undefined || req.body.auth_secret_key === null
          ? null
          : text(req.body.auth_secret_key, 3, 128);
      if (!name || !url) {
        sendError(res, 400, "INVALID_MCP_SERVER", "name and url are required.");
        return;
      }
      try {
        const server = await registry.register(req.tejauraSession!.owner_id, {
          name,
          url,
          auth_secret_key: authKey,
        });
        res.status(201).json({ ok: true, data: { server } });
      } catch (err) {
        sendError(
          res,
          400,
          "MCP_REGISTRATION_FAILED",
          err instanceof Error ? err.message : "MCP registration failed.",
        );
      }
    },
  );

  app.post(
    "/api/mcp/servers/:id/refresh",
    requireOwnerAuth("governance:write"),
    async (req: AuthedRequest, res: Response) => {
      const serverId = text(req.params.id, 3, 128);
      if (!serverId) {
        sendError(res, 400, "INVALID_MCP_SERVER_ID", "Valid MCP server id required.");
        return;
      }
      try {
        const server = await registry.refresh(req.tejauraSession!.owner_id, serverId);
        res.json({ ok: true, data: { server } });
      } catch (err) {
        const message = err instanceof Error ? err.message : "MCP refresh failed.";
        sendError(res, message.includes("not found") ? 404 : 400, "MCP_REFRESH_FAILED", message);
      }
    },
  );

  app.delete(
    "/api/mcp/servers/:id",
    requireOwnerAuth("governance:write"),
    (req: AuthedRequest, res: Response) => {
      const serverId = text(req.params.id, 3, 128);
      if (!serverId) {
        sendError(res, 400, "INVALID_MCP_SERVER_ID", "Valid MCP server id required.");
        return;
      }
      try {
        registry.remove(req.tejauraSession!.owner_id, serverId);
        res.json({ ok: true, data: { removed: true } });
      } catch (err) {
        const message = err instanceof Error ? err.message : "MCP removal failed.";
        sendError(res, message.includes("not found") ? 404 : 400, "MCP_REMOVE_FAILED", message);
      }
    },
  );
}

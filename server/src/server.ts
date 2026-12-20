/**
 * Weave Realtime + HTTP API Server
 * Pure dependency-injected server factory: no process.exit, no dotenv, no process.env reads.
 */

import { Hocuspocus } from "@hocuspocus/server";
import { Logger } from "@hocuspocus/extension-logger";
import * as Y from "yjs";
import { createServer, type IncomingMessage, type ServerResponse } from "http";
import { parse } from "url";
import createAdapter from "crossws/adapters/node";
import { organizeWithAI, type OrganizeLLMConfig } from "./ai.js";

export interface BoardStorage {
  load(boardId: string): Promise<Uint8Array | null>;
  store(boardId: string, bytes: Uint8Array): Promise<void>;
}

export interface ServerLogger {
  log(...data: unknown[]): void;
  error(...data: unknown[]): void;
}

export interface StartServerOptions {
  port?: number;
  storage: BoardStorage;
  llm: OrganizeLLMConfig;
  allowedOrigins: string[];
  logger?: ServerLogger;
  storeDebounceMs?: number;
}

export interface ServerHandle {
  port: number;
  close(): Promise<void>;
}

const BOARD_ID_REGEX = /^[A-Za-z0-9_-]{1,128}$/;

export function isValidBoardId(boardId: string): boolean {
  return BOARD_ID_REGEX.test(boardId);
}

function isWebSocketPath(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname.startsWith("/websocket") ||
    pathname.startsWith("/hocuspocus")
  );
}

export async function startServer(
  options: StartServerOptions,
): Promise<ServerHandle> {
  const logger: ServerLogger = options.logger ?? console;
  const storeDebounceMs = options.storeDebounceMs ?? 2000;
  const allowedOrigins = options.allowedOrigins;

  const pendingStores = new Map<
    string,
    { update: Uint8Array; timeout: ReturnType<typeof setTimeout> }
  >();
  const corruptBoards = new Set<string>();

  async function flushPendingStores(): Promise<void> {
    const entries = Array.from(pendingStores.entries());
    for (const [, entry] of entries) {
      clearTimeout(entry.timeout);
    }
    pendingStores.clear();

    for (const [documentName, entry] of entries) {
      if (corruptBoards.has(documentName)) continue;
      try {
        await options.storage.store(documentName, entry.update);
        logger.log(`Flushed pending store for: ${documentName}`);
      } catch (error) {
        logger.error(`Failed to flush store for ${documentName}:`, error);
      }
    }
  }

  function debouncedStore(documentName: string, update: Uint8Array): void {
    const existing = pendingStores.get(documentName);
    if (existing) {
      clearTimeout(existing.timeout);
    }

    const timeout = setTimeout(async () => {
      pendingStores.delete(documentName);
      try {
        await options.storage.store(documentName, update);
        logger.log(`Stored board: ${documentName}`);
      } catch (error) {
        logger.error(`Failed to store document ${documentName}:`, error);
      }
    }, storeDebounceMs);

    pendingStores.set(documentName, { update, timeout });
  }

  const hocuspocus = new Hocuspocus({
    extensions: options.logger ? [] : [new Logger()],
    async onConnect(data) {
      if (!isValidBoardId(data.documentName)) {
        throw new Error(`Invalid board id: ${data.documentName}`);
      }
      logger.log(`Client connected to: ${data.documentName}`);
    },
    async onLoadDocument(data) {
      const { documentName } = data;
      if (!isValidBoardId(documentName)) {
        throw new Error(`Invalid board id: ${documentName}`);
      }

      logger.log(`Loading document: ${documentName}`);
      const doc = new Y.Doc();

      const storedUpdate = await options.storage.load(documentName);
      if (storedUpdate) {
        if (corruptBoards.has(documentName)) {
          logger.error(
            `REFUSING connection: Board ${documentName} has corrupt stored data (${storedUpdate.length} bytes).`,
          );
          throw new Error(
            `Board ${documentName} has corrupt data and cannot be loaded`,
          );
        }

        try {
          Y.applyUpdate(doc, storedUpdate);
          logger.log(`Applied stored update for: ${documentName}`);
        } catch (error) {
          logger.error(
            `CORRUPT UPDATE: Board ${documentName} (${storedUpdate.length} bytes) failed to decode: ${(error as Error).message}`,
          );
          corruptBoards.add(documentName);
          throw new Error(
            `Board ${documentName} has corrupt stored data (${storedUpdate.length} bytes): ${(error as Error).message}`,
          );
        }
      } else {
        logger.log(`Created new document: ${documentName}`);
      }

      return doc;
    },
    async onStoreDocument(data) {
      const { documentName, document } = data;
      if (!isValidBoardId(documentName) || corruptBoards.has(documentName)) {
        return;
      }

      const update = Y.encodeStateAsUpdate(document);
      debouncedStore(documentName, update);
    },
    async onChange(data) {
      logger.log(`Document changed: ${data.documentName}`);
    },
    async onDisconnect(data) {
      logger.log(`Client disconnected from: ${data.documentName}`);
    },
  });

  const httpServer = createServer(
    async (req: IncomingMessage, res: ServerResponse) => {
      const parsedUrl = parse(req.url || "", true);
      const pathname = parsedUrl.pathname || "";

      const origin = req.headers.origin || "";
      const isAllowedOrigin =
        allowedOrigins.includes(origin) || allowedOrigins.includes("*");

      const corsOrigin = isAllowedOrigin
        ? origin || "*"
        : allowedOrigins[0] || "";
      if (corsOrigin) {
        res.setHeader("Access-Control-Allow-Origin", corsOrigin);
      }
      res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS, GET");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      res.setHeader("Access-Control-Allow-Credentials", "true");

      if (req.method === "OPTIONS") {
        res.writeHead(204);
        res.end();
        return;
      }

      if (pathname === "/api/ai/organize" && req.method === "POST") {
        try {
          const ip =
            (req.headers["x-forwarded-for"] as string) ||
            req.socket.remoteAddress ||
            "unknown";

          let body = "";
          for await (const chunk of req) {
            body += chunk;
            if (body.length > 100_000) {
              res.writeHead(413, { "Content-Type": "application/json" });
              res.end(
                JSON.stringify({
                  success: false,
                  error: "Request body too large",
                }),
              );
              return;
            }
          }

          if (!body) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({ success: false, error: "Empty request body" }),
            );
            return;
          }

          let requestData: unknown;
          try {
            requestData = JSON.parse(body);
          } catch {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ success: false, error: "Invalid JSON" }));
            return;
          }

          const notes =
            requestData &&
            typeof requestData === "object" &&
            "notes" in requestData
              ? (
                  requestData as {
                    notes: Array<{
                      id: string;
                      type: string;
                      text: string;
                      x: number;
                      y: number;
                    }>;
                  }
                ).notes
              : undefined;

          const result = await organizeWithAI(
            notes as Array<{
              id: string;
              type: string;
              text: string;
              x: number;
              y: number;
            }>,
            ip,
            options.llm,
          );

          if (result.success) {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ success: true, data: result.data }));
          } else {
            if (result.retryAfterSeconds !== undefined) {
              res.setHeader("Retry-After", String(result.retryAfterSeconds));
            }
            res.writeHead(result.statusCode, {
              "Content-Type": "application/json",
            });
            res.end(
              JSON.stringify({ success: false, error: result.error }),
            );
          }
        } catch (error) {
          logger.error("AI organize error:", error);
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              success: false,
              error: "Internal server error. Please try again.",
            }),
          );
        }
        return;
      }

      if (pathname === "/health" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "ok" }));
        return;
      }

      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Not found" }));
    },
  );

  const wsAdapter = createAdapter({
    hooks: {
      upgrade: async (request) => {
        const url = new URL(request.url);
        if (isWebSocketPath(url.pathname)) {
          return;
        }
        return new Response(null, { status: 404 });
      },
      open: (peer) => {
        const ws = peer.websocket as unknown as Parameters<
          typeof hocuspocus.handleConnection
        >[0] & {
          on?: (event: string, listener: () => void) => void;
        };
        const request = new Request(peer.request.url, {
          method: "GET",
          headers: peer.request.headers,
        });

        const clientConnection = hocuspocus.handleConnection(ws, request);
        peer.context._hocuspocus = clientConnection;
        ws.on?.("pong", () => {
          clientConnection.touch();
        });
      },
      message: (peer, message) => {
        const conn = peer.context._hocuspocus as
          | { handleMessage(data: Uint8Array): void }
          | undefined;
        conn?.handleMessage(message.uint8Array());
      },
      close: (peer, event) => {
        const conn = peer.context._hocuspocus as
          | { handleClose(event?: { code?: number; reason?: string }): void }
          | undefined;
        conn?.handleClose({
          code: event.code,
          reason: event.reason,
        });
      },
      error: (peer, error) => {
        logger.error("WebSocket error for peer:", peer.id, error);
      },
    },
  });

  httpServer.on("upgrade", async (req, socket, head) => {
    const parsedUrl = parse(req.url || "", true);
    const pathname = parsedUrl.pathname || "";

    if (isWebSocketPath(pathname)) {
      await wsAdapter.handleUpgrade(req, socket, head);
    } else {
      socket.destroy();
    }
  });

  const requestedPort = options.port ?? 1234;
  const actualPort = await new Promise<number>((resolve, reject) => {
    const onError = (err: Error) => {
      httpServer.off("error", onError);
      reject(err);
    };
    httpServer.once("error", onError);
    httpServer.listen(requestedPort, () => {
      httpServer.off("error", onError);
      const address = httpServer.address();
      resolve(
        address && typeof address === "object" ? address.port : requestedPort,
      );
    });
  });

  let closed = false;

  return {
    port: actualPort,
    async close(): Promise<void> {
      if (closed) return;
      closed = true;

      hocuspocus.closeConnections();
      wsAdapter.closeAll();

      // Capture any open/modified Hocuspocus documents before flushing
      for (const doc of Array.from(hocuspocus.documents.values())) {
        const documentName = doc.name;
        if (isValidBoardId(documentName) && !corruptBoards.has(documentName)) {
          const update = Y.encodeStateAsUpdate(doc);
          const existing = pendingStores.get(documentName);
          if (existing) {
            clearTimeout(existing.timeout);
          }
          pendingStores.set(documentName, {
            update,
            timeout: setTimeout(() => {}, 0),
          });
        }
      }

      hocuspocus.flushPendingStores();
      await hocuspocus.hooks("onDestroy", { instance: hocuspocus });
      await flushPendingStores();

      httpServer.closeAllConnections?.();
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
    },
  };
}

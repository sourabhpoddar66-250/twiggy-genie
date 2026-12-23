import fs from "node:fs";
import path from "node:path";
import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { config, resolveLlmConfig } from "./config.js";
import { getDb } from "./db/index.js";
import { seedDatabase } from "./db/seed.js";
import { CommerceError } from "./domain/commerce.js";
import { handleMcpRequest } from "./mcp/mcpServer.js";
import authRoutes from "./routes/authRoutes.js";
import chatRoutes from "./routes/chatRoutes.js";
import commerceRoutes from "./routes/commerceRoutes.js";

export function createApp() {
  const app = express();

  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow same-origin, curl, MCP Inspector, Claude Desktop, and configured web origins
        if (!origin) return callback(null, true);
        if (config.allowedOrigins.includes("*") || config.allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(null, true);
      },
      credentials: true,
    })
  );

  app.use(express.json({ limit: "2mb" }));

  // Health & diagnostics
  app.get("/health", async (_req, res) => {
    const db = await getDb();
    const llm = resolveLlmConfig();
    const restCount = await db.query<{ cnt: string }>("SELECT COUNT(*)::text AS cnt FROM restaurants");
    const dishCount = await db.query<{ cnt: string }>("SELECT COUNT(*)::text AS cnt FROM dishes");
    res.json({
      ok: true,
      service: "twiggy-genie",
      dbMode: db.mode,
      restaurants: Number(restCount.rows[0]?.cnt ?? 0),
      dishes: Number(dishCount.rows[0]?.cnt ?? 0),
      llmEngine: llm.provider === "none" ? "deterministic-mcp" : `${llm.provider}:${llm.model}`,
      mcpEndpoint: "/mcp",
      evalTokenEndpoint: "POST /api/eval/token",
      timestamp: new Date().toISOString(),
    });
  });

  // Remote Streamable HTTP MCP Endpoint (authenticated via Bearer token)
  app.all("/mcp", (req, res) => {
    handleMcpRequest(req, res).catch((err) => {
      console.error("[mcp] Unhandled:", err);
      if (!res.headersSent) {
        res.status(500).json({ error: "Internal MCP error" });
      }
    });
  });

  // REST API
  app.use("/api", authRoutes);
  app.use("/api", commerceRoutes);
  app.use("/api", chatRoutes);

  // Serve built React frontend in production (single-container deployment!)
  if (fs.existsSync(config.webDistDir)) {
    app.use(express.static(config.webDistDir));
    app.get(/^(?!\/api|\/mcp|\/health).*/, (_req, res) => {
      res.sendFile(path.join(config.webDistDir, "index.html"));
    });
  }

  // Error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof CommerceError) {
      res.status(err.status).json({
        error: err.code,
        message: err.message,
        ...(err.details ?? {}),
      });
      return;
    }
    console.error("[server] Error:", err);
    res.status(500).json({
      error: "INTERNAL_ERROR",
      message: err instanceof Error ? err.message : "Unexpected server error",
    });
  });

  return app;
}

async function start() {
  const db = await getDb();
  const seeded = await seedDatabase(db);
  const app = createApp();

  app.listen(config.port, config.host, () => {
    const llm = resolveLlmConfig();
    console.log(
      `[twiggy-genie] Listening on http://${config.host}:${config.port} | DB=${db.mode} | seeded=${seeded.restaurants}R/${seeded.dishes}D | MCP=/mcp | LLM=${llm.provider}:${llm.model}`
    );
  });
}

// Only start HTTP listener when executed directly (not imported by tests)
if (
  import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` ||
  process.argv[1]?.endsWith("index.ts") ||
  process.argv[1]?.endsWith("index.js")
) {
  start().catch((err) => {
    console.error("[twiggy-genie] Fatal startup error:", err);
    process.exit(1);
  });
}

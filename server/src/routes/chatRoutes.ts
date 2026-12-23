import crypto from "node:crypto";
import { Router } from "express";
import { z } from "zod";
import { runGenieAgent, type AgentChatMessage } from "../agent/genieAgent.js";
import { requireAuth, type AuthedRequest } from "../auth/auth.js";
import { config } from "../config.js";
import { getDb } from "../db/index.js";

const router = Router();

const chatBodySchema = z.object({
  message: z.string().min(1).max(1000),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string(),
        metadata: z.record(z.unknown()).optional(),
      })
    )
    .optional(),
});

// GET /api/chat/history
router.get("/chat/history", requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const db = await getDb();
    const rows = await db.query<Record<string, unknown>>(
      `SELECT id, role, content, metadata, created_at
       FROM user_chat_history
       WHERE user_id = $1
       ORDER BY created_at ASC
       LIMIT 60`,
      [req.user!.id]
    );
    res.json({
      messages: rows.rows.map((r) => ({
        id: String(r.id),
        role: String(r.role),
        content: String(r.content),
        metadata: (r.metadata as Record<string, unknown>) ?? {},
        createdAt: String(r.created_at),
      })),
    });
  } catch (err) {
    next(err);
  }
});

// DELETE /api/chat/history
router.delete("/chat/history", requireAuth, async (req: AuthedRequest, res, next) => {
  try {
    const db = await getDb();
    await db.query("DELETE FROM user_chat_history WHERE user_id = $1", [req.user!.id]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/**
 * G1: Streaming Genie chat over SSE, executing every tool call against our REAL /mcp server!
 */
router.post("/chat", requireAuth, async (req: AuthedRequest, res) => {
  const parsed = chatBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Message is required" });
    return;
  }

  const user = req.user!;
  const token = req.token!;
  const db = await getDb();

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders?.();

  const sendEvent = (event: string, data: unknown) => {
    if (!res.writableEnded) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  };

  try {
    // Load persisted conversation context if caller didn't supply explicit history
    let history: AgentChatMessage[] = (parsed.data.history as AgentChatMessage[] | undefined) ?? [];
    if (history.length === 0) {
      const dbHist = await db.query<Record<string, unknown>>(
        `SELECT role, content, metadata
         FROM user_chat_history
         WHERE user_id = $1
         ORDER BY created_at DESC
         LIMIT 12`,
        [user.id]
      );
      history = dbHist.rows.reverse().map((r) => ({
        role: String(r.role) as "user" | "assistant",
        content: String(r.content),
        metadata: (r.metadata as AgentChatMessage["metadata"]) ?? undefined,
      }));
    }

    const userMsgId = `MSG-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
    await db.query(
      `INSERT INTO user_chat_history (id, user_id, role, content, metadata)
       VALUES ($1,$2,'user',$3,'{}'::jsonb)`,
      [userMsgId, user.id, parsed.data.message]
    );

    const mcpUrl = `http://127.0.0.1:${config.port}/mcp`;

    const result = await runGenieAgent({
      user,
      token,
      mcpUrl,
      message: parsed.data.message,
      history,
      onEvent: (ev) => sendEvent(ev.type, ev.data),
    });

    const assistantMsgId = `MSG-${crypto.randomBytes(5).toString("hex").toUpperCase()}`;
    const metadata = {
      toolTrace: result.toolTrace,
      preview: result.preview,
      order: result.order,
      engine: result.engine,
      latencyMs: result.latencyMs,
      estimatedCostUsd: result.estimatedCostUsd,
      pendingConfirmationId: result.pendingConfirmationId,
      requiresHighValueAck: result.requiresHighValueAck,
      highValuePrompted: result.highValuePrompted,
    };

    await db.query(
      `INSERT INTO user_chat_history (id, user_id, role, content, metadata)
       VALUES ($1,$2,'assistant',$3,$4::jsonb)`,
      [assistantMsgId, user.id, result.reply, JSON.stringify(metadata)]
    );

    sendEvent("done", {
      id: assistantMsgId,
      reply: result.reply,
      ...metadata,
    });
  } catch (err) {
    console.error("[chat] Error:", err);
    sendEvent("error", {
      error: err instanceof Error ? err.message : "Failed to run Genie agent",
    });
  } finally {
    res.end();
  }
});

export default router;

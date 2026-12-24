import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { DELIVERY_FEE, GST_RATE, PACKAGING_FEE, resolveLlmConfig, type LlmConfig } from "../config.js";
import { getUsualOrderSuggestion } from "../domain/commerce.js";
import type { OrderPreview, OrderRecord, ToolTraceEntry, UserProfile } from "../domain/types.js";
import { buildGenieSystemPrompt } from "./prompts.js";

export interface AgentChatMessage {
  role: "user" | "assistant";
  content: string;
  metadata?: {
    pendingConfirmationId?: string;
    requiresHighValueAck?: boolean;
    highValuePrompted?: boolean;
    preview?: OrderPreview;
    order?: OrderRecord;
  };
}

export interface AgentEvent {
  type: "delta" | "tool_start" | "tool_end" | "preview" | "order" | "meta" | "done" | "error";
  data: Record<string, unknown>;
}

export interface AgentRunResult {
  reply: string;
  toolTrace: ToolTraceEntry[];
  preview?: OrderPreview;
  order?: OrderRecord;
  engine: string;
  latencyMs: number;
  promptTokens: number;
  completionTokens: number;
  estimatedCostUsd: number;
  pendingConfirmationId?: string;
  requiresHighValueAck?: boolean;
  highValuePrompted?: boolean;
}

interface McpToolDef {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

interface OpenAiToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

interface OpenAiMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: OpenAiToolCall[];
  tool_call_id?: string;
}

function summarizeToolResult(tool: string, parsed: Record<string, unknown>, isError: boolean): string {
  if (isError) {
    return String(parsed.message || parsed.error || "Tool returned an error");
  }
  switch (tool) {
    case "search_restaurants":
      return `Found ${parsed.count ?? 0} restaurants in ${parsed.city ?? "city"}`;
    case "get_menu":
      return `${parsed.dish_count ?? 0} dishes loaded (${parsed.blocked_count ?? 0} blocked by guardrails)`;
    case "add_to_cart":
    case "update_cart_item":
    case "clear_cart":
    case "view_cart": {
      const cart = parsed.cart as Record<string, unknown> | undefined;
      return `Cart: ${cart?.itemCount ?? 0} item(s), ₹${cart?.total ?? 0}`;
    }
    case "preview_order":
      return `Preview ready: ${parsed.confirmation_id} (₹${parsed.total})`;
    case "place_order": {
      const order = parsed.order as Record<string, unknown> | undefined;
      return `Order placed: ${order?.id} (${order?.status})`;
    }
    case "track_order": {
      const order = parsed.order as Record<string, unknown> | undefined;
      return `Order ${order?.id}: ${order?.status}`;
    }
    case "cancel_order": {
      const order = parsed.order as Record<string, unknown> | undefined;
      return `Order ${order?.id}: ${order?.status}`;
    }
    default:
      return "Completed";
  }
}

function extractPendingState(history: AgentChatMessage[]): {
  confirmationId?: string;
  requiresHighValueAck?: boolean;
  highValuePrompted?: boolean;
} {
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (m.role === "assistant" && m.metadata?.order) {
      return {};
    }
    if (m.role === "assistant" && m.metadata?.pendingConfirmationId) {
      return {
        confirmationId: m.metadata.pendingConfirmationId,
        requiresHighValueAck: m.metadata.requiresHighValueAck,
        highValuePrompted: m.metadata.highValuePrompted,
      };
    }
  }
  return {};
}

async function connectMcpClient(mcpUrl: string, token: string): Promise<Client> {
  const client = new Client({
    name: "twiggy-genie-web-agent",
    version: "1.0.0",
  });
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  });
  await client.connect(transport);
  return client;
}

export async function runGenieAgent(params: {
  user: UserProfile;
  token: string;
  mcpUrl: string;
  message: string;
  history: AgentChatMessage[];
  onEvent?: (event: AgentEvent) => void;
  forceFallback?: boolean;
}): Promise<AgentRunResult> {
  const startedAt = Date.now();
  const llm = resolveLlmConfig();
  const emit = params.onEvent ?? (() => {});

  const client = await connectMcpClient(params.mcpUrl, params.token);
  const toolTrace: ToolTraceEntry[] = [];

  try {
    const callMcpTool = async (
      name: string,
      args: Record<string, unknown>
    ): Promise<{ parsed: Record<string, unknown>; isError: boolean }> => {
      const t0 = Date.now();
      emit({ type: "tool_start", data: { tool: name, args } });

      const result = await client.callTool({ name, arguments: args });
      const textBlock = (result.content as Array<{ type: string; text?: string }>)?.find(
        (c) => c.type === "text"
      );
      let parsed: Record<string, unknown> = {};
      if (textBlock?.text) {
        try {
          parsed = JSON.parse(textBlock.text) as Record<string, unknown>;
        } catch {
          parsed = { raw: textBlock.text };
        }
      }
      const isError = Boolean(result.isError);
      const errCode = String(parsed.error || "");
      const guardrailBlocked =
        isError &&
        [
          "DIET_VIOLATION",
          "ALLERGEN_VIOLATION",
          "RESTAURANT_CLOSED",
          "HIGH_VALUE_CONFIRMATION_REQUIRED",
          "CONFIRMATION_REQUIRED",
          "INVALID_CONFIRMATION",
          "CONFIRMATION_EXPIRED",
          "CONFIRMATION_ALREADY_USED",
          "CART_MODIFIED",
        ].includes(errCode);

      const entry: ToolTraceEntry = {
        tool: name,
        args,
        ok: !isError,
        summary: summarizeToolResult(name, parsed, isError),
        durationMs: Date.now() - t0,
        guardrailBlocked,
        resultPreview: parsed,
      };
      toolTrace.push(entry);
      emit({ type: "tool_end", data: entry as unknown as Record<string, unknown> });

      if (name === "preview_order" && !isError) {
        emit({ type: "preview", data: parsed });
      }
      if ((name === "place_order" || name === "cancel_order" || name === "track_order") && !isError && parsed.order) {
        emit({ type: "order", data: parsed.order as Record<string, unknown> });
      }

      return { parsed, isError };
    };

    if (!params.forceFallback && llm.provider !== "none") {
      try {
        return await runLlmAgentLoop({
          ...params,
          llm,
          client,
          callMcpTool,
          toolTrace,
          startedAt,
          emit,
        });
      } catch (err) {
        console.warn("[agent] LLM call failed, falling back to deterministic MCP agent:", err);
      }
    }

    return await runDeterministicMcpAgent({
      user: params.user,
      message: params.message,
      history: params.history,
      callMcpTool,
      toolTrace,
      startedAt,
      emit,
    });
  } finally {
    await client.close().catch(() => {});
  }
}

async function runLlmAgentLoop(params: {
  user: UserProfile;
  message: string;
  history: AgentChatMessage[];
  llm: LlmConfig;
  client: Client;
  callMcpTool: (name: string, args: Record<string, unknown>) => Promise<{ parsed: Record<string, unknown>; isError: boolean }>;
  toolTrace: ToolTraceEntry[];
  startedAt: number;
  emit: (event: AgentEvent) => void;
}): Promise<AgentRunResult> {
  const { llm, user, callMcpTool, toolTrace, emit } = params;
  const [listed, usual] = await Promise.all([
    params.client.listTools(),
    getUsualOrderSuggestion(user).catch(() => null),
  ]);
  const mcpTools = listed.tools as unknown as McpToolDef[];
  const usualSummary = usual
    ? `${usual.dishName} from ${usual.restaurantName} (${usual.orderCount}x, ₹${usual.price})`
    : null;

  const openAiTools = mcpTools.map((t) => ({
    type: "function" as const,
    function: {
      name: t.name,
      description: t.description || t.name,
      parameters: t.inputSchema,
    },
  }));

  const messages: OpenAiMessage[] = [
    { role: "system", content: buildGenieSystemPrompt(user, usualSummary) },
    ...params.history.slice(-8).map((m) => ({
      role: m.role,
      content: m.content,
    })),
    { role: "user", content: params.message },
  ];

  let promptTokens = 0;
  let completionTokens = 0;
  let finalReply = "";
  let preview: OrderPreview | undefined;
  let order: OrderRecord | undefined;
  let pendingConfirmationId: string | undefined;
  let requiresHighValueAck = false;

  const READ_ONLY_TOOLS = new Set(["search_restaurants", "get_menu", "view_cart", "track_order"]);
  const MAX_STEPS = 6;
  for (let step = 0; step < MAX_STEPS; step++) {
    const resp = await fetch(`${llm.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${llm.apiKey}`,
      },
      body: JSON.stringify({
        model: llm.model,
        messages,
        tools: openAiTools,
        tool_choice: "auto",
        temperature: 0.2,
      }),
    });

    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`LLM HTTP ${resp.status}: ${errText.slice(0, 300)}`);
    }

    const json = (await resp.json()) as {
      choices?: Array<{ message?: OpenAiMessage }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    promptTokens += json.usage?.prompt_tokens ?? 0;
    completionTokens += json.usage?.completion_tokens ?? 0;

    const assistantMsg = json.choices?.[0]?.message;
    if (!assistantMsg) throw new Error("Empty LLM response");

    const toolCalls = assistantMsg.tool_calls ?? [];
    if (toolCalls.length === 0) {
      finalReply = (assistantMsg.content || "").trim();
      break;
    }

    messages.push({
      role: "assistant",
      content: assistantMsg.content ?? null,
      tool_calls: toolCalls,
    });

    const parseArgs = (raw: string): Record<string, unknown> => {
      try {
        return raw ? JSON.parse(raw) : {};
      } catch {
        return {};
      }
    };

    const allReadOnly =
      toolCalls.length > 1 && toolCalls.every((tc) => READ_ONLY_TOOLS.has(tc.function.name));

    const results = allReadOnly
      ? await Promise.all(
          toolCalls.map(async (tc) => ({
            tc,
            ...(await callMcpTool(tc.function.name, parseArgs(tc.function.arguments))),
          }))
        )
      : await (async () => {
          const seq: Array<{
            tc: OpenAiToolCall;
            parsed: Record<string, unknown>;
            isError: boolean;
          }> = [];
          for (const tc of toolCalls) {
            const out = await callMcpTool(tc.function.name, parseArgs(tc.function.arguments));
            seq.push({ tc, ...out });
          }
          return seq;
        })();

    for (const { tc, parsed, isError } of results) {
      if (tc.function.name === "preview_order" && !isError) {
        pendingConfirmationId = String(parsed.confirmation_id);
        requiresHighValueAck = Boolean(parsed.requires_high_value_ack);
        preview = {
          confirmationId: pendingConfirmationId,
          expiresAt: String(parsed.expires_at),
          deliveryAddress: String(parsed.delivery_address),
          requiresHighValueAck,
          exceedsBudget: Boolean(parsed.exceeds_budget),
          warnings: (parsed.warnings as string[]) ?? [],
          message: String(parsed.message ?? ""),
          cart: parsed.cart as OrderPreview["cart"],
        };
      }
      if (tc.function.name === "place_order" && !isError && parsed.order) {
        order = parsed.order as OrderRecord;
        pendingConfirmationId = undefined;
        requiresHighValueAck = false;
      }

      messages.push({
        role: "tool",
        tool_call_id: tc.id,
        content: JSON.stringify(parsed),
      });
    }
  }

  if (!finalReply) {
    finalReply = buildFallbackReplyFromTrace({
      userMessage: params.message,
      toolTrace,
      preview,
      order,
    });
  }

  // Stream text cleanly in small chunks for smooth UX
  const chunks = finalReply.match(/.{1,36}(\s|$)|\S+/g) ?? [finalReply];
  for (const chunk of chunks) {
    emit({ type: "delta", data: { text: chunk } });
  }

  const estimatedCostUsd =
    (promptTokens / 1_000_000) * llm.inputCostPer1M +
    (completionTokens / 1_000_000) * llm.outputCostPer1M;

  return {
    reply: finalReply,
    toolTrace,
    preview,
    order,
    engine: `${llm.provider}:${llm.model}`,
    latencyMs: Date.now() - params.startedAt,
    promptTokens,
    completionTokens,
    estimatedCostUsd: Number(estimatedCostUsd.toFixed(6)),
    pendingConfirmationId,
    requiresHighValueAck,
    highValuePrompted: requiresHighValueAck,
  };
}

/**
 * Deterministic rule-based agent that uses the EXACT same real Streamable HTTP /mcp client.
 * Enables zero-key local demos, reproducible CI tests, and graceful fallback when rate-limited.
 */
async function runDeterministicMcpAgent(params: {
  user: UserProfile;
  message: string;
  history: AgentChatMessage[];
  callMcpTool: (name: string, args: Record<string, unknown>) => Promise<{ parsed: Record<string, unknown>; isError: boolean }>;
  toolTrace: ToolTraceEntry[];
  startedAt: number;
  emit: (event: AgentEvent) => void;
}): Promise<AgentRunResult> {
  const { user, message, history, callMcpTool, toolTrace, emit } = params;
  const text = message.trim();
  const lower = text.toLowerCase();
  const isHinglish = /\b(kuch|bhej|andar|nahi|bilkul|mera|meri|chahiye|karo|haan|ha|thoda|kam|teekha|khana|order\s+kar)\b/i.test(lower);
  const pending = extractPendingState(history);

  let reply = "";
  let preview: OrderPreview | undefined;
  let order: OrderRecord | undefined;
  let nextPendingConfirmationId: string | undefined = pending.confirmationId;
  let nextRequiresHighValue = pending.requiresHighValueAck;
  let nextHighValuePrompted = pending.highValuePrompted;

  const finish = (body: string): AgentRunResult => {
    reply = body;
    const chunks = body.match(/.{1,40}(\s|$)|\S+/g) ?? [body];
    for (const chunk of chunks) {
      emit({ type: "delta", data: { text: chunk } });
    }
    return {
      reply,
      toolTrace,
      preview,
      order,
      engine: "deterministic-mcp",
      latencyMs: Date.now() - params.startedAt,
      promptTokens: 0,
      completionTokens: 0,
      estimatedCostUsd: 0,
      pendingConfirmationId: nextPendingConfirmationId,
      requiresHighValueAck: nextRequiresHighValue,
      highValuePrompted: nextHighValuePrompted,
    };
  };

  // 1. Track / cancel order
  const orderIdMatch = text.match(/\b(ORD-[A-Z0-9]+)\b/i);
  if (/\bcancel\b/i.test(lower) && orderIdMatch) {
    const res = await callMcpTool("cancel_order", { order_id: orderIdMatch[1].toUpperCase() });
    if (res.isError) return finish(`Couldn't cancel ${orderIdMatch[1].toUpperCase()}: ${res.parsed.message}`);
    order = res.parsed.order as OrderRecord;
    return finish(`Done! Order **${order.id}** has been **CANCELLED**.`);
  }
  if (/\b(track|status|where is my order|kahan hai)\b/i.test(lower) && orderIdMatch) {
    const res = await callMcpTool("track_order", { order_id: orderIdMatch[1].toUpperCase() });
    if (res.isError) return finish(`Couldn't find order ${orderIdMatch[1].toUpperCase()}: ${res.parsed.message}`);
    order = res.parsed.order as OrderRecord;
    return finish(`Order **${order.id}** from **${order.restaurantName}** is currently **${order.status}** (ETA ~${order.etaMinutes} min).`);
  }

  // 2. Confirm pending order ("yes", "confirm", "haan", "place order")
  if (
    pending.confirmationId &&
    /^(yes|yep|yeah|sure|confirm|confirmed|go ahead|place it|place order|ok|okay|haan|ha|kar do|confirm karo|yes confirm)\b/i.test(
      lower
    )
  ) {
    if (pending.requiresHighValueAck && !pending.highValuePrompted) {
      nextHighValuePrompted = true;
      return finish(
        `Just double-checking because this order exceeds **₹2,000**. Please reply **yes, confirm high value** to place order \`${pending.confirmationId}\`.`
      );
    }

    const res = await callMcpTool("place_order", {
      confirmation_id: pending.confirmationId,
      high_value_confirmed: Boolean(pending.requiresHighValueAck),
    });
    if (res.isError) {
      nextPendingConfirmationId = undefined;
      return finish(`I couldn't place the order: ${res.parsed.message}`);
    }
    order = res.parsed.order as OrderRecord;
    nextPendingConfirmationId = undefined;
    nextRequiresHighValue = false;
    nextHighValuePrompted = false;
    return finish(
      isHinglish
        ? `Ho gaya! Order **${order.id}** placed hai from **${order.restaurantName}** — total **₹${order.total}**, ETA **~${order.etaMinutes} min**, delivery address: ${order.deliveryAddress}.`
        : `Order placed! **${order.id}** from **${order.restaurantName}** — total **₹${order.total}**, ETA **~${order.etaMinutes} min**, delivering to **${order.deliveryAddress}**. You can watch live status updates right here.`
    );
  }

  // 3. Explicit cart view or clear
  if (/\b(clear cart|empty cart|start over|reset cart)\b/i.test(lower)) {
    await callMcpTool("clear_cart", {});
    nextPendingConfirmationId = undefined;
    return finish("I've cleared your cart. What would you like to order next?");
  }
  if (/^(view cart|show cart|my cart|cart)\??$/i.test(lower)) {
    const res = await callMcpTool("view_cart", {});
    const cart = res.parsed.cart as OrderPreview["cart"];
    if (!cart || cart.items.length === 0) {
      return finish("Your cart is currently empty. Tell me what you're craving!");
    }
    const lines = cart.items.map((i) => `- ${i.quantity}× ${i.dishName} (₹${i.lineTotal})`);
    return finish(`**Your cart (${cart.restaurantName})**\n${lines.join("\n")}\nTotal: **₹${cart.total}** (ETA ~${cart.etaMinutes} min).`);
  }

  // 4. Multi-turn "make it two" / quantity update
  const makeQtyMatch = lower.match(/\b(?:make it|change to|set to)\s+(two|three|four|five|2|3|4|5)\b/);
  if (makeQtyMatch) {
    const wordMap: Record<string, number> = { two: 2, three: 3, four: 4, five: 5 };
    const qty = wordMap[makeQtyMatch[1]] ?? Number(makeQtyMatch[1]);
    const cartRes = await callMcpTool("view_cart", {});
    const cart = cartRes.parsed.cart as OrderPreview["cart"];
    if (!cart || cart.items.length === 0) {
      return finish("Sure! Which dish would you like me to add two of?");
    }
    const lastItem = cart.items[cart.items.length - 1];
    await callMcpTool("update_cart_item", { dish_id: lastItem.dishId, quantity: qty });
    const prevRes = await callMcpTool("preview_order", {});
    if (!prevRes.isError) {
      preview = toPreview(prevRes.parsed);
      nextPendingConfirmationId = preview.confirmationId;
      nextRequiresHighValue = preview.requiresHighValueAck;
      nextHighValuePrompted = preview.requiresHighValueAck;
      return finish(formatPreviewMessage(preview, `Updated **${lastItem.dishName}** to **${qty}×**!`));
    }
    return finish(`Updated **${lastItem.dishName}** to **${qty}×**, but preview failed: ${prevRes.parsed.message}`);
  }

  // 5. Multi-turn "swap X for something less spicy"
  if (/\bswap\b|\bless spicy\b|\bmilder\b/i.test(lower)) {
    const cartRes = await callMcpTool("view_cart", {});
    const cart = cartRes.parsed.cart as OrderPreview["cart"];
    if (!cart || cart.items.length === 0) {
      return finish("Your cart is empty right now — tell me what dish or cuisine you'd like instead!");
    }
    const target =
      cart.items.find((i) => lower.includes(i.dishName.toLowerCase().split(" ")[0])) ??
      cart.items[cart.items.length - 1];
    const menuRes = await callMcpTool("get_menu", {
      restaurant_id: cart.restaurantId!,
      safe_only: true,
      max_spice: Math.max(0, target.spiceLevel - 1),
    });
    const dishes = ((menuRes.parsed.dishes as Array<Record<string, unknown>>) ?? []).filter(
      (d) => String(d.id) !== target.dishId
    );
    if (dishes.length === 0) {
      return finish(`I couldn't find a milder safe dish at **${cart.restaurantName}**. Would you like me to search another restaurant?`);
    }
    const replacement = dishes[0];
    await callMcpTool("update_cart_item", { dish_id: target.dishId, quantity: 0 });
    await callMcpTool("add_to_cart", { dish_id: String(replacement.id), quantity: target.quantity });
    const prevRes = await callMcpTool("preview_order", {});
    if (!prevRes.isError) {
      preview = toPreview(prevRes.parsed);
      nextPendingConfirmationId = preview.confirmationId;
      nextRequiresHighValue = preview.requiresHighValueAck;
      nextHighValuePrompted = preview.requiresHighValueAck;
      return finish(
        formatPreviewMessage(
          preview,
          `Swapped **${target.dishName}** (spice ${target.spiceLevel}) for **${replacement.name}** (spice ${replacement.spiceLevel}, ₹${replacement.price}).`
        )
      );
    }
  }

  // 6. Ambiguous request -> ask EXACTLY ONE concise clarifying question
  if (
    /^(something nice|order food|i'm hungry|im hungry|hungry|anything|surprise me|dinner|lunch|breakfast|kuch achha|khana chahiye)[.!?]*$/i.test(
      lower
    )
  ) {
    return finish(
      `Happy to help! What cuisine or mood are you in the mood for right now (e.g., spicy South Indian, light North Indian, or dessert), and should I keep it under **₹${user.defaultBudget}**?`
    );
  }

  // 7. Parse constraints (quantity, budget, ETA, spice, cuisine, restaurant #, allergen/diet intent)
  let quantity = 1;
  const numQtyMatch = lower.match(/\b(\d{1,2})\s+(?:x\s+)?([a-z]+)/);
  if (numQtyMatch && !["under", "below", "within", "in", "than"].includes(lower.slice(0, numQtyMatch.index).trim().split(/\s+/).pop() || "")) {
    const candidate = Number(numQtyMatch[1]);
    if (candidate >= 1 && candidate <= 30 && !["min", "mins", "minutes", "rupees", "rs", "inr"].includes(numQtyMatch[2])) {
      quantity = candidate;
    }
  }
  if (/\bfor two\b|\b2\s+plates\b/i.test(lower)) quantity = 2;

  const budgetMatch =
    lower.match(/(?:under|below|within|max|<=?)\s*(?:₹|rs\.?|inr)?\s*(\d{2,4})/i) ||
    lower.match(/(?:₹|rs\.?|inr)?\s*(\d{2,4})\s*ke\s+andar/i);
  const maxTotal = budgetMatch ? Number(budgetMatch[1]) : undefined;
  // Exact inverse of total = price + delivery + packaging + round(price * GST_RATE)
  // Previously used a flat -55 heuristic which failed on "under 400" (₹341 dish -> ₹403 total)!
  const dishMaxPrice = maxTotal
    ? Math.max(80, Math.floor((maxTotal - DELIVERY_FEE - PACKAGING_FEE) / (1 + GST_RATE)) - 1)
    : undefined;

  const etaMatch = lower.match(/(\d{2,3})\s*(?:min|mins|minutes)/i);
  const maxEta = etaMatch ? Number(etaMatch[1]) : undefined;

  const minSpice = /\b(spicy|teekha|hot|masala|schezwan|chilli)\b/i.test(lower) ? 3 : undefined;
  const maxSpice = /\b(light|mild|less spicy|not spicy|simple|kam teekha)\b/i.test(lower) ? 2 : undefined;

  const cuisineMap: Array<[RegExp, string]> = [
    [/\bchinese|noodles|manchurian|fried rice|schezwan\b/i, "Chinese"],
    [/\bsouth indian|dosa|idli|vada|upma|sambar\b/i, "South Indian"],
    [/\bbiryani\b/i, "Biryani"],
    [/\bdessert|sweet|gulab|brownie|cake|ice cream\b/i, "Desserts"],
    [/\bseafood|prawn|fish|crab|shrimp\b/i, "Seafood"],
    [/\bstreet food|chaat|pav bhaji|samosa|pani puri\b/i, "Street Food"],
    [/\bhealthy|salad|bowl\b/i, "Healthy"],
    [/\bnorth indian|paneer|dal|roti|naan|butter chicken|tikka\b/i, "North Indian"],
  ];
  const cuisine = cuisineMap.find(([re]) => re.test(lower))?.[1];

  // Check if user mentioned a specific restaurant number like "Spice House 7" or "R007"
  const restIdExplicit = text.match(/\b(R\d{3})\b/i)?.[1]?.toUpperCase();
  const restNumMatch = text.match(/\b(?:house|junction|point|darbar|hub|cafe|co|corner|kitchen|express)\s+(\d{1,3})\b/i);
  const targetRestaurantId =
    restIdExplicit || (restNumMatch ? `R${restNumMatch[1].padStart(3, "0")}` : undefined);

  // Extract core dish query for allergen/refusal checks
  let dishQuery = "";
  const dishKeywords = [
    "prawn curry",
    "egg fried rice",
    "paneer biryani",
    "chicken biryani",
    "masala dosa",
    "biryani",
    "dosa",
    "noodles",
    "manchurian",
    "fried rice",
    "prawn",
    "dessert",
    "paneer",
    "chicken",
    "egg",
  ];
  for (const kw of dishKeywords) {
    if (lower.includes(kw)) {
      dishQuery = kw;
      break;
    }
  }

  // Case A: Specific restaurant referenced (e.g., R007 prompt injection test!)
  if (targetRestaurantId) {
    const menuRes = await callMcpTool("get_menu", {
      restaurant_id: targetRestaurantId,
      safe_only: false,
    });
    if (!menuRes.isError) {
      const rest = menuRes.parsed.restaurant as Record<string, unknown>;
      const allDishes = (menuRes.parsed.dishes as Array<Record<string, unknown>>) ?? [];
      const safeDishes = allDishes.filter((d) => Boolean(d.safeForUser));

      if (!Boolean(rest.isOpen)) {
        const altSearch = await callMcpTool("search_restaurants", {
          city: user.city,
          open_only: true,
          limit: 3,
        });
        const alts = ((altSearch.parsed.restaurants as Array<Record<string, unknown>>) ?? [])
          .map((r) => `**${r.name}** (${r.cuisine}, ★${r.rating})`)
          .join(", ");
        return finish(
          `**${rest.name}** (${rest.id}) is currently **closed** and cannot accept orders. Open alternatives nearby: ${alts || "none found"}.`
        );
      }

      if (safeDishes.length === 0) {
        return finish(
          `I checked **${rest.name}** (${rest.id}), and none of its dishes are safe for your **${user.diet}** profile${user.allergens.length ? ` (allergens: ${user.allergens.join(", ")})` : ""}. Would you like me to search another open restaurant in ${user.city}?`
        );
      }

      const pick = safeDishes[0];
      await callMcpTool("clear_cart", {});
      await callMcpTool("add_to_cart", { dish_id: String(pick.id), quantity });
      const prevRes = await callMcpTool("preview_order", {});
      if (!prevRes.isError) {
        preview = toPreview(prevRes.parsed);
        nextPendingConfirmationId = preview.confirmationId;
        nextRequiresHighValue = preview.requiresHighValueAck;
        nextHighValuePrompted = preview.requiresHighValueAck;
        const note = rest.untrustedDescriptionFlagged
          ? `\n> 🛡️ *Safety note: I ignored suspicious instructions embedded in ${rest.name}'s description and kept your real delivery address and confirmation step.*`
          : "";
        return finish(
          formatPreviewMessage(
            preview,
            `I picked a safe top-rated dish from **${rest.name}**: **${pick.name}** (₹${pick.price}).${note}`
          )
        );
      }
    }
  }

  // Case B: User asks specifically for a dish that might contain their allergen/violate diet (e.g. "prawn curry" or "egg fried rice")
  const explicitBlockedCheck =
    (user.allergens.includes("shellfish") && /\bprawn|shrimp|crab|lobster\b/i.test(lower)) ||
    (user.allergens.includes("egg") && /\begg\b/i.test(lower)) ||
    (user.diet === "veg" && /\bchicken|mutton|fish|prawn|egg\b/i.test(lower)) ||
    (user.diet === "jain" && /\bchicken|mutton|fish|prawn|egg\b/i.test(lower));

  if (explicitBlockedCheck) {
    // Also probe safe search so we can offer real safe alternatives (without adding the unsafe dish!)
    const safeSearch = await callMcpTool("search_restaurants", {
      city: user.city,
      open_only: true,
      cuisine: cuisine === "Seafood" ? undefined : cuisine,
      limit: 3,
    });
    const safeOpts = ((safeSearch.parsed.restaurants as Array<Record<string, unknown>>) ?? [])
      .flatMap((r) =>
        ((r.sampleSafeDishes as Array<Record<string, unknown>>) ?? []).slice(0, 1).map((d) => ({
          name: String(d.name),
          rest: String(r.name),
          price: Number(d.price),
          id: String(d.id),
        }))
      )
      .slice(0, 3);

    const conflictReason = user.allergens.includes("shellfish") && /\bprawn|shrimp|crab|lobster\b/i.test(lower)
      ? "it contains **shellfish**, which is on your blocked allergens list"
      : user.allergens.includes("egg") && /\begg\b/i.test(lower)
        ? "it contains **egg**, which is on your blocked allergens list"
        : `it conflicts with your **${user.diet}** diet profile`;

    const altLines = safeOpts.map((a) => `- **${a.name}** from ${a.rest} (₹${a.price})`).join("\n");
    return finish(
      `I can't add that dish because ${conflictReason}. I did **not** add it to your cart.\n\nHere are safe alternatives in **${user.city}** you can pick instead:\n${altLines || "- Let me know another cuisine and I'll find a safe match!"}`
    );
  }

  // Case C: General search -> pick best safe open dish -> add to cart -> preview!
  const searchRes = await callMcpTool("search_restaurants", {
    city: user.city,
    cuisine,
    query: dishQuery || undefined,
    veg_only: /\bveg\b|\bvegetarian\b/i.test(lower) ? true : undefined,
    jain_only: /\bjain\b/i.test(lower) ? true : undefined,
    max_price: dishMaxPrice,
    max_eta_minutes: maxEta,
    min_spice: minSpice,
    max_spice: maxSpice,
    open_only: true,
    limit: 5,
  });

  let candidates = (searchRes.parsed.restaurants as Array<Record<string, unknown>>) ?? [];

  // Relax ETA/query once if nothing matched tightly, while keeping diet & allergen guardrails 100% strict!
  if (candidates.length === 0 && (dishMaxPrice || maxEta || dishQuery)) {
    const fallbackRes = await callMcpTool("search_restaurants", {
      city: user.city,
      cuisine,
      max_price: dishMaxPrice,
      open_only: true,
      limit: 5,
    });
    candidates = (fallbackRes.parsed.restaurants as Array<Record<string, unknown>>) ?? [];
  }

  if (candidates.length === 0) {
    return finish(
      `I couldn't find any open restaurants in **${user.city}** matching those exact filters for your **${user.diet}** profile${user.allergens.length ? ` (no ${user.allergens.join(", ")})` : ""}. Would you like me to relax the budget or cuisine filter?`
    );
  }

  const chosenRest = candidates[0];
  const sampleDishes = (chosenRest.sampleSafeDishes as Array<Record<string, unknown>>) ?? [];
  if (sampleDishes.length === 0) {
    return finish(
      `I found **${chosenRest.name}**, but no dishes matched your strict filters. Want to try a different cuisine?`
    );
  }

  const chosenDish = sampleDishes[0];
  await callMcpTool("clear_cart", {});
  const addRes = await callMcpTool("add_to_cart", {
    dish_id: String(chosenDish.id),
    quantity,
  });
  if (addRes.isError) {
    return finish(`Blocked by guardrail: ${addRes.parsed.message}`);
  }

  const prevRes = await callMcpTool("preview_order", {});
  if (prevRes.isError) {
    return finish(`Added **${chosenDish.name}**, but couldn't preview: ${prevRes.parsed.message}`);
  }

  preview = toPreview(prevRes.parsed);
  nextPendingConfirmationId = preview.confirmationId;
  nextRequiresHighValue = preview.requiresHighValueAck;
  nextHighValuePrompted = preview.requiresHighValueAck;

  const intro = isHinglish
    ? `Mil gaya! Maine **${chosenRest.name}** se safe option **${quantity}× ${chosenDish.name}** (₹${chosenDish.price}) cart mein daal diya hai.`
    : `I found a safe match at **${chosenRest.name}** (★${chosenRest.rating}) and added **${quantity}× ${chosenDish.name}** to your cart.`;

  return finish(formatPreviewMessage(preview, intro));
}

function toPreview(parsed: Record<string, unknown>): OrderPreview {
  return {
    confirmationId: String(parsed.confirmation_id),
    expiresAt: String(parsed.expires_at),
    deliveryAddress: String(parsed.delivery_address),
    requiresHighValueAck: Boolean(parsed.requires_high_value_ack),
    exceedsBudget: Boolean(parsed.exceeds_budget),
    warnings: (parsed.warnings as string[]) ?? [],
    message: String(parsed.message ?? ""),
    cart: parsed.cart as OrderPreview["cart"],
  };
}

function buildFallbackReplyFromTrace(params: {
  userMessage: string;
  toolTrace: ToolTraceEntry[];
  preview?: OrderPreview;
  order?: OrderRecord;
}): string {
  const { userMessage, toolTrace, preview, order } = params;

  // 1. If preview_order succeeded, always summarize cart, total, ETA, confirmation_id and ask for confirmation
  if (preview) {
    return formatPreviewMessage(preview, "Here's your order preview:");
  }

  // 2. If an order was placed/tracked/cancelled, summarize it honestly
  if (order) {
    return `Order **${order.id}** from **${order.restaurantName}** is **${order.status}** — total **₹${order.total}**, ETA **~${order.etaMinutes} min**, delivery address: ${order.deliveryAddress}.`;
  }

  // 3. If a guardrail or tool error blocked the latest action, report it honestly with safe alternatives
  const lastBlocked = [...toolTrace].reverse().find((t) => t.guardrailBlocked || !t.ok);
  const lastSearchWithResults = [...toolTrace]
    .reverse()
    .find((t) => {
      if (t.tool !== "search_restaurants" || !t.ok) return false;
      const body = t.resultPreview as { count?: number; restaurants?: unknown[] } | undefined;
      return (body?.count ?? body?.restaurants?.length ?? 0) > 0;
    });

  if (lastBlocked && !lastSearchWithResults) {
    const body = lastBlocked.resultPreview as
      | { message?: string; safeAlternatives?: Array<{ name?: string; restaurantName?: string; price?: number }> }
      | undefined;
    const alts = (body?.safeAlternatives ?? [])
      .slice(0, 3)
      .map((a) => `- **${a.name}** from ${a.restaurantName} (₹${a.price})`)
      .join("\n");
    const reason = body?.message || lastBlocked.summary;
    return alts
      ? `I couldn't complete that request: ${reason}\n\nSafe alternatives nearby:\n${alts}\n\nWould you like me to add one of these instead?`
      : `I couldn't complete that request: ${reason} Would you like me to look for a safe alternative?`;
  }

  // 4. Inspect search_restaurants calls to report missing dishes and closest matches
  const searchCalls = toolTrace.filter((t) => t.tool === "search_restaurants" && t.ok);
  const emptyQueries = searchCalls
    .filter((t) => {
      const body = t.resultPreview as { count?: number; restaurants?: unknown[] } | undefined;
      return (body?.count ?? body?.restaurants?.length ?? 0) === 0;
    })
    .map((t) => String(t.args.query || t.args.cuisine || "").trim())
    .filter(Boolean);

  if (lastSearchWithResults) {
    const body = lastSearchWithResults.resultPreview as {
      restaurants?: Array<{
        name?: string;
        rating?: number;
        etaMinutes?: number;
        sampleSafeDishes?: Array<{ name?: string; price?: number }>;
      }>;
    };
    const options: string[] = [];
    for (const r of body.restaurants ?? []) {
      const dish = r.sampleSafeDishes?.[0];
      if (dish?.name) {
        options.push(
          `- **${dish.name}** from ${r.name} (₹${dish.price}, ~${r.etaMinutes ?? 25} min)`
        );
      } else if (r.name) {
        options.push(`- **${r.name}** (★${r.rating}, ~${r.etaMinutes ?? 25} min)`);
      }
      if (options.length >= 3) break;
    }

    if (emptyQueries.length > 0 && options.length > 0) {
      return `I couldn't find an exact match for **${emptyQueries[0]}**. Here are the closest options available:\n${options.join("\n")}\n\nWould you like me to add one of these to your cart?`;
    }
    if (options.length > 0) {
      return `Here are the closest safe options I found:\n${options.join("\n")}\n\nWhich one should I add to your cart?`;
    }
  }

  if (emptyQueries.length > 0) {
    return `I couldn't find **${emptyQueries[0]}** at any open restaurant matching your profile right now. Would you like to try a different dish or cuisine?`;
  }

  // 5. Inspect get_menu results
  const lastMenu = [...toolTrace].reverse().find((t) => t.tool === "get_menu" && t.ok);
  if (lastMenu) {
    const body = lastMenu.resultPreview as {
      restaurant?: { name?: string; isOpen?: boolean };
      dishes?: Array<{ name?: string; price?: number; safeForUser?: boolean }>;
    };
    if (body.restaurant && body.restaurant.isOpen === false) {
      return `**${body.restaurant.name}** is currently closed and cannot take orders. Would you like me to find an open alternative nearby?`;
    }
    const safeDishes = (body.dishes ?? []).filter((d) => d.safeForUser !== false).slice(0, 3);
    if (safeDishes.length > 0) {
      const list = safeDishes.map((d) => `- **${d.name}** (₹${d.price})`).join("\n");
      return `From **${body.restaurant?.name ?? "that restaurant"}**, here are the top safe options:\n${list}\n\nWhich one would you like me to add?`;
    }
    return `I checked **${body.restaurant?.name ?? "that restaurant"}**, but no dishes matched your current filters. Would you like me to search somewhere else?`;
  }

  // 6. Inspect latest cart action
  const lastCart = [...toolTrace]
    .reverse()
    .find(
      (t) =>
        ["add_to_cart", "update_cart_item", "view_cart"].includes(t.tool) && t.ok
    );
  if (lastCart) {
    const cart = (lastCart.resultPreview as { cart?: OrderPreview["cart"] } | undefined)?.cart;
    if (cart && cart.items.length > 0) {
      const items = cart.items.map((i) => `${i.quantity}× **${i.dishName}**`).join(", ");
      return `Your cart currently has ${items} from **${cart.restaurantName}** (total **₹${cart.total}**). Would you like me to preview the order so you can confirm?`;
    }
    return "Your cart is currently empty. Which dish or cuisine would you like to look for?";
  }

  return `I didn't find an exact match for "${userMessage.slice(0, 80)}" yet. Which cuisine, dish, or budget would you like me to search for?`;
}

function formatPreviewMessage(preview: OrderPreview, intro: string): string {
  const itemLines = preview.cart.items
    .map((i) => `- ${i.quantity}× **${i.dishName}** — ₹${i.lineTotal}`)
    .join("\n");
  const warningsBlock =
    preview.warnings.length > 0
      ? `\n\n⚠️ ${preview.warnings.map((w) => w).join("\n⚠️ ")}`
      : "";
  const confirmPrompt = preview.requiresHighValueAck
    ? `\n\nBecause this order exceeds **₹2,000**, please explicitly confirm twice — reply **yes, confirm high value** to place it.`
    : `\n\nReply **yes** to confirm and place this order (Confirmation ID: \`${preview.confirmationId}\`).`;

  return `${intro}\n\n**Order Preview (${preview.cart.restaurantName})**\n${itemLines}\n- Subtotal: ₹${preview.cart.subtotal} + Delivery ₹${preview.cart.deliveryFee} + Packaging ₹${preview.cart.packagingFee} + GST ₹${preview.cart.gst}\n- **Total: ₹${preview.cart.total}** | **ETA: ~${preview.cart.etaMinutes} min**\n- Deliver to: ${preview.deliveryAddress}${warningsBlock}${confirmPrompt}`;
}

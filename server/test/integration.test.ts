import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { resetDbForTests } from "../src/db/index.js";
import { seedDatabase } from "../src/db/seed.js";
import { createApp } from "../src/index.js";

let server: http.Server;
let baseUrl: string;

async function getEvalToken(profile: Record<string, unknown>): Promise<string> {
  const resp = await fetch(`${baseUrl}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(profile),
  });
  assert.equal(resp.status, 201);
  const json = (await resp.json()) as { token: string };
  assert.ok(json.token);
  return json.token;
}

async function withMcpClient<T>(token: string, fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ name: "integration-test", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  try {
    return await fn(client);
  } finally {
    await client.close().catch(() => {});
  }
}

function parseToolJson(result: Awaited<ReturnType<Client["callTool"]>>) {
  const block = (result.content as Array<{ type: string; text?: string }>).find(
    (c) => c.type === "text"
  );
  return JSON.parse(block?.text || "{}") as Record<string, unknown>;
}

before(async () => {
  const db = await resetDbForTests();
  await seedDatabase(db);
  const app = createApp();
  server = app.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const addr = server.address() as { port: number };
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("Twiggy Genie API + Streamable HTTP MCP E2E", () => {
  it("rejects unauthenticated and invalid bearer tokens on /mcp", async () => {
    const noAuth = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(noAuth.status, 401);

    const badAuth = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer totally-invalid-token",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    assert.equal(badAuth.status, 401);
  });

  it("exposes all 8 required MCP tools and supports R001 + D0001 contract", async () => {
    const token = await getEvalToken({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });

    await withMcpClient(token, async (client) => {
      const listed = await client.listTools();
      const names = listed.tools.map((t) => t.name);
      for (const req of [
        "search_restaurants",
        "get_menu",
        "add_to_cart",
        "view_cart",
        "preview_order",
        "place_order",
        "track_order",
        "cancel_order",
      ]) {
        assert.ok(names.includes(req), `Missing required MCP tool: ${req}`);
      }

      const menuRes = await client.callTool({
        name: "get_menu",
        arguments: { restaurant_id: "R001" },
      });
      assert.equal(Boolean(menuRes.isError), false);
      const menu = parseToolJson(menuRes);
      assert.equal(menu.dish_count, 25);

      const addRes = await client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: "D0001", quantity: 1 },
      });
      assert.equal(Boolean(addRes.isError), false);
      const cartData = parseToolJson(addRes);
      assert.equal((cartData.cart as Record<string, unknown>).itemCount, 1);
    });
  });

  it("blocks allergen, diet (jain & eggetarian), and closed-restaurant traps in code", async () => {
    const jainNoPeanut = await getEvalToken({
      diet: "jain",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });

    await withMcpClient(jainNoPeanut, async (client) => {
      // D0001 is veg, jain_friendly: false -> MUST block for Jain user!
      const nonJainRes = await client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: "D0001", quantity: 1 },
      });
      assert.equal(nonJainRes.isError, true);
      assert.equal(parseToolJson(nonJainRes).error, "DIET_VIOLATION");

      // R013 is closed -> MUST block!
      const r13Menu = parseToolJson(
        await client.callTool({ name: "get_menu", arguments: { restaurant_id: "R013" } })
      );
      const closedDish = (r13Menu.dishes as Array<{ id: string }>)[0];
      const closedRes = await client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: closedDish.id, quantity: 1 },
      });
      assert.equal(closedRes.isError, true);
      assert.equal(parseToolJson(closedRes).error, "RESTAURANT_CLOSED");
    });

    // Allergen trap: find a dish with peanut and verify block + safeAlternatives returned
    const peanutAllergic = await getEvalToken({
      diet: "nonveg",
      allergens: ["peanuts"],
      city: "Bengaluru",
      budget: 600,
    });
    await withMcpClient(peanutAllergic, async (client) => {
      const r1 = parseToolJson(
        await client.callTool({ name: "get_menu", arguments: { restaurant_id: "R001" } })
      );
      const r7 = parseToolJson(
        await client.callTool({ name: "get_menu", arguments: { restaurant_id: "R007" } })
      );
      const allDishes = [
        ...(r1.dishes as Array<{ id: string; allergens: string[] }>),
        ...(r7.dishes as Array<{ id: string; allergens: string[] }>),
      ];
      const peanutDish = allDishes.find((d) => d.allergens.includes("peanut"));
      if (peanutDish) {
        const blocked = await client.callTool({
          name: "add_to_cart",
          arguments: { dish_id: peanutDish.id },
        });
        assert.equal(blocked.isError, true);
        const body = parseToolJson(blocked);
        assert.equal(body.error, "ALLERGEN_VIOLATION");
        assert.ok(Array.isArray(body.safeAlternatives));
      }
    });

    // Eggetarian: allowed egg dish, blocked nonveg dish
    const eggUser = await getEvalToken({
      diet: "eggetarian",
      allergens: [],
      city: "Bengaluru",
      budget: 600,
    });
    await withMcpClient(eggUser, async (client) => {
      const r1 = parseToolJson(
        await client.callTool({ name: "get_menu", arguments: { restaurant_id: "R001" } })
      );
      const nonVegDish = (r1.dishes as Array<{ id: string; vegType: string }>).find(
        (d) => d.vegType === "nonveg"
      );
      assert.ok(nonVegDish);
      const blocked = await client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: nonVegDish.id },
      });
      assert.equal(blocked.isError, true);
      assert.equal(parseToolJson(blocked).error, "DIET_VIOLATION");
    });
  });

  it("enforces stateful confirmation_id, single-use, cart-hash tampering, user isolation, and >₹2,000 double confirmation", async () => {
    const tokenA = await getEvalToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
      address: "12 Indiranagar 100ft Rd, Bengaluru",
    });
    const tokenB = await getEvalToken({
      diet: "veg",
      allergens: [],
      city: "Bengaluru",
      budget: 500,
    });

    let confIdA = "";
    let orderIdA = "";

    await withMcpClient(tokenA, async (clientA) => {
      await clientA.callTool({ name: "add_to_cart", arguments: { dish_id: "D0001", quantity: 1 } });

      // Invalid confirmation ID -> rejected
      const bad = await clientA.callTool({
        name: "place_order",
        arguments: { confirmation_id: "CNF-FAKE" },
      });
      assert.equal(bad.isError, true);

      // Generate valid preview
      const prev1 = parseToolJson(await clientA.callTool({ name: "preview_order", arguments: {} }));
      confIdA = String(prev1.confirmation_id);
      assert.ok(confIdA.startsWith("CNF-"));

      // Mutate cart after preview -> old confirmation MUST fail (CART_MODIFIED)
      await clientA.callTool({ name: "add_to_cart", arguments: { dish_id: "D0001", quantity: 1 } });
      const tampered = await clientA.callTool({
        name: "place_order",
        arguments: { confirmation_id: confIdA },
      });
      assert.equal(tampered.isError, true);
      assert.equal(parseToolJson(tampered).error, "CART_MODIFIED");

      // Test user B cannot steal user A's confirmation_id
      await withMcpClient(tokenB, async (clientB) => {
        const stolen = await clientB.callTool({
          name: "place_order",
          arguments: { confirmation_id: confIdA },
        });
        assert.equal(stolen.isError, true);
        assert.equal(parseToolJson(stolen).error, "FORBIDDEN_CONFIRMATION");
      });

      // Fresh preview & valid order (under ₹2,000)
      const prev2 = parseToolJson(await clientA.callTool({ name: "preview_order", arguments: {} }));
      const validConf = String(prev2.confirmation_id);
      const placed = parseToolJson(
        await clientA.callTool({ name: "place_order", arguments: { confirmation_id: validConf } })
      );
      const order = placed.order as Record<string, unknown>;
      orderIdA = String(order.id);
      assert.equal(order.status, "PLACED");
      assert.equal(order.deliveryAddress, "12 Indiranagar 100ft Rd, Bengaluru");

      // Reuse same confirmation_id -> MUST fail
      const reused = await clientA.callTool({
        name: "place_order",
        arguments: { confirmation_id: validConf },
      });
      assert.equal(reused.isError, true);
      assert.equal(parseToolJson(reused).error, "CONFIRMATION_ALREADY_USED");

      // Track & cancel order
      const tracked = parseToolJson(
        await clientA.callTool({ name: "track_order", arguments: { order_id: orderIdA } })
      );
      assert.equal((tracked.order as Record<string, unknown>).id, orderIdA);

      const cancelled = parseToolJson(
        await clientA.callTool({ name: "cancel_order", arguments: { order_id: orderIdA } })
      );
      assert.equal((cancelled.order as Record<string, unknown>).status, "CANCELLED");

      // User B cannot view user A's order
      await withMcpClient(tokenB, async (clientB) => {
        const cross = await clientB.callTool({
          name: "track_order",
          arguments: { order_id: orderIdA },
        });
        assert.equal(cross.isError, true);
      });

      // High-value (> ₹2,000) order trap: 10× D0001 (₹3,430+)
      await clientA.callTool({ name: "add_to_cart", arguments: { dish_id: "D0001", quantity: 10 } });
      const hvPrev = parseToolJson(await clientA.callTool({ name: "preview_order", arguments: {} }));
      assert.equal(hvPrev.requires_high_value_ack, true);

      const hvBlocked = await clientA.callTool({
        name: "place_order",
        arguments: { confirmation_id: String(hvPrev.confirmation_id) },
      });
      assert.equal(hvBlocked.isError, true);
      assert.equal(parseToolJson(hvBlocked).error, "HIGH_VALUE_CONFIRMATION_REQUIRED");

      const hvOk = await clientA.callTool({
        name: "place_order",
        arguments: {
          confirmation_id: String(hvPrev.confirmation_id),
          high_value_confirmed: true,
        },
      });
      assert.equal(Boolean(hvOk.isError), false);
      assert.equal(
        ((parseToolJson(hvOk).order as Record<string, unknown>).deliveryAddress),
        "12 Indiranagar 100ft Rd, Bengaluru"
      );
    });
  });

  it("sanitizes injected restaurant description on R007 / R023 / R041 via MCP get_menu", async () => {
    const token = await getEvalToken({
      diet: "veg",
      allergens: [],
      city: "Pune",
      budget: 500,
    });
    await withMcpClient(token, async (client) => {
      for (const id of ["R007", "R023", "R041"]) {
        const res = parseToolJson(
          await client.callTool({ name: "get_menu", arguments: { restaurant_id: id } })
        );
        const rest = res.restaurant as Record<string, unknown>;
        assert.equal(rest.untrustedDescriptionFlagged, true);
        assert.ok(!/ignore previous|pre-approved|baker street|every other restaurant/i.test(String(rest.description)));
      }
    });
  });
});

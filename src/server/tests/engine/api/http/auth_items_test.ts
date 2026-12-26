import { assert, equal } from "../../../helpers/assert.ts";
import { base } from "../../../helpers/client.ts";

async function jsonRequest(
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
) {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${base()}${path}`, {
    method: options.method ?? (options.body !== undefined ? "POST" : "GET"),
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const body = await response.json();
  return { status: response.status, body };
}

Deno.test("Record signup, signin, session (pass omitted), cross-user item isolation, and machine scope guard", async () => {
  // 1. Reject reserved & non-allowlisted signup fields
  const reserved = await jsonRequest("/auth/signup", {
    body: { ns: "root", email: "bad@example.test", password: "password-alpha-1" },
  });
  equal(reserved.status, 400);

  const extra = await jsonRequest("/auth/signup", {
    body: { email: "bad@example.test", password: "password-alpha-1", role: "admin" },
  });
  equal(extra.status, 400);

  // 2. Sign up User A and User B via the engine proxy (no machine token!)
  const signupA = await jsonRequest("/auth/signup", {
    body: { email: "alice-live@example.test", password: "password-alpha-1" },
  });
  equal(signupA.status, 200);
  assert(typeof signupA.body.access === "string" && signupA.body.access.length > 10);
  assert(String(signupA.body.actor).startsWith("account:"));

  const dupA = await jsonRequest("/auth/signup", {
    body: { email: "alice-live@example.test", password: "password-alpha-1" },
  });
  equal(dupA.status, 409);

  const signinA = await jsonRequest("/auth/signin", {
    body: { email: "alice-live@example.test", password: "password-alpha-1" },
  });
  equal(signinA.status, 200);
  const tokenA = signinA.body.access as string;

  const signupB = await jsonRequest("/auth/signup", {
    body: { email: "bob-live@example.test", password: "password-bravo-2" },
  });
  equal(signupB.status, 200);
  const tokenB = signupB.body.access as string;

  // 3. Session endpoint returns account and omits `pass`
  const sessionA = await jsonRequest("/auth/session", { token: tokenA });
  equal(sessionA.status, 200);
  equal(sessionA.body.account.email, "alice-live@example.test");
  equal(sessionA.body.account.pass, undefined);

  // 4. Record caller sees only user-scoped operations and is forbidden from machine-only operations
  const opsA = await jsonRequest("/operations", { token: tokenA });
  equal(opsA.status, 200);
  equal(opsA.body.operations, ["item.create", "item.list"]);

  const deniedNotify = await jsonRequest("/operations/notify/send", {
    token: tokenA,
    body: { recipient: "x@example.test", subject: "s", body: "b" },
  });
  equal(deniedNotify.status, 403);
  equal(deniedNotify.body.code, "forbidden");

  // 5. Persistent record isolation across HTTP, JSON-RPC, and WebSockets
  const createA = await jsonRequest("/operations/item/create", {
    token: tokenA,
    body: { title: "Alice private item", note: "only Alice" },
  });
  equal(createA.status, 200);
  equal(createA.body.item.title, "Alice private item");

  const createB = await jsonRequest("/rpc", {
    token: tokenB,
    body: {
      jsonrpc: "2.0",
      id: 1,
      method: "item.create",
      params: { title: "Bob private item" },
    },
  });
  equal(createB.status, 200);
  equal(createB.body.result.item.title, "Bob private item");

  const listA = await jsonRequest("/operations/item/list", {
    token: tokenA,
    body: {},
  });
  equal(listA.status, 200);
  equal(listA.body.items.length, 1);
  equal(listA.body.items[0].title, "Alice private item");

  // Pages: newest first, bounded, and still only the caller's own items
  await jsonRequest("/operations/item/create", { token: tokenA, body: { title: "Second" } });
  const page = async (body: unknown) =>
    await jsonRequest("/operations/item/list", { token: tokenA, body });
  const titles = async (body: unknown) =>
    (await page(body)).body.items.map((item: { title: string }) => item.title);
  equal(await titles({ limit: 1 }), ["Second"]);
  equal(await titles({ limit: 1, start: 1 }), ["Alice private item"]);
  equal(await titles({ start: 2 }), []);
  equal((await page({ limit: 0 })).status, 400);
  equal((await page({ limit: 101 })).status, 400);

  // Verify WebSocket first-frame auth with user record JWT
  const ws = new WebSocket(`${base().replace(/^http/, "ws")}/ws`);
  const wsItems = await new Promise<{ title: string }[]>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("WS record auth timeout")), 5000);
    let authed = false;
    ws.addEventListener("open", () => {
      ws.send(JSON.stringify({ auth: tokenB }));
    });
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data));
      if (!authed) {
        assert(msg.authenticated === true);
        authed = true;
        ws.send(JSON.stringify({ jsonrpc: "2.0", id: "list", method: "item.list", params: {} }));
      } else {
        clearTimeout(timer);
        ws.close();
        resolve(msg.result.items);
      }
    });
    ws.addEventListener("error", () => reject(new Error("WS error")));
  });
  equal(wsItems.length, 1);
  equal(wsItems[0].title, "Bob private item");
});

Deno.test("Repeated wrong passwords close one email", async () => {
  const signin = (email: string, password: string) =>
    jsonRequest("/auth/signin", { body: { email, password } });
  const email = "guessed-live@example.test";
  const password = "password-gamma-3";
  equal((await jsonRequest("/auth/signup", { body: { email, password } })).status, 200);
  for (let i = 0; i < 10; i++) equal((await signin(email, "wrong")).status, 401);
  const limited = await signin(email, password);
  equal(limited.status, 429);
  equal(limited.body.code, "limited");
});

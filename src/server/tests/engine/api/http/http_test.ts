import { assert, equal, rejects } from "../../../helpers/assert.ts";
import { api, base, contract, invoke, notify, report, token } from "../../../helpers/client.ts";
Deno.test("HTTP registry dispatch, faults, body limit and artifact access", async () => {
  const list = await api<{ operations: string[] }>("/operations");
  assert(list.operations.includes("notify.send"));
  assert(list.operations.includes("system.enqueue"));
  contract("notify.SendResult", await invoke("notify.send", notify()));
  const result = contract("report.GenerateResult", await invoke("report.generate", report()));
  const response = await fetch(`${base()}/artifacts/${result.artifact_id}`, {
    headers: { Authorization: `Bearer ${token()}` },
  });
  equal(response.status, 200);
  assert(response.headers.get("content-disposition")?.includes("attachment"));
  equal(response.headers.get("x-content-type-options"), "nosniff");
  const body = await response.text();
  equal(new TextEncoder().encode(body).length, result.bytes);
  const denied = await fetch(`${base()}/artifacts/${result.artifact_id}`);
  equal(denied.status, 401);
  await denied.body?.cancel();
  await rejects(() => invoke("notify.send", { ...notify(), extra: true }));
  await rejects(() => invoke("missing.operation", {}));
  const malformed = await fetch(`${base()}/operations/notify/send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token()}` },
    body: "{",
  });
  equal(malformed.status, 400);
  equal((await malformed.json()).code, "invalid");
  const large = await fetch(`${base()}/operations/notify/send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token()}` },
    body: "x".repeat(100_000),
  });
  equal(large.status, 413);
  await large.body?.cancel();
  const invalid = await fetch(`${base()}/artifacts/unsafe.txt`, {
    headers: { Authorization: `Bearer ${token()}` },
  });
  equal(invalid.status, 400);
  await invalid.body?.cancel();
  const preflightAllowed = await fetch(`${base()}/operations/notify/send`, {
    method: "OPTIONS",
    headers: {
      Origin: "http://localhost:5173",
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "authorization, content-type",
    },
  });
  equal(preflightAllowed.status, 204);
  equal(preflightAllowed.headers.get("access-control-allow-origin"), "http://localhost:5173");
  await preflightAllowed.body?.cancel();
  const preflightBlocked = await fetch(`${base()}/operations/notify/send`, {
    method: "OPTIONS",
    headers: {
      Origin: "https://evil.example",
      "Access-Control-Request-Method": "POST",
    },
  });
  equal(preflightBlocked.status, 403);
  await preflightBlocked.body?.cancel();
  // /api/* belongs to the gateway in front of the server (it removes the prefix): no route here may use it.
  for (const path of ["/api", "/api/notify/send", "/api/health"]) {
    const prefixed = await fetch(`${base()}${path}`, {
      headers: { Authorization: `Bearer ${token()}` },
    });
    equal(prefixed.status, 404);
    await prefixed.body?.cancel();
  }
});

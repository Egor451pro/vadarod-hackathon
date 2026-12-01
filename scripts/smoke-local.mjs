const base = "http://127.0.0.1:3000";

async function timed(label, fn, ms = 8000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const result = await fn(ctrl.signal);
    console.log(`OK ${label}`, result);
    return result;
  } catch (e) {
    console.error(`FAIL ${label}`, e.name, e.message);
    throw e;
  } finally {
    clearTimeout(t);
  }
}

const health = await timed("health", (signal) =>
  fetch(`${base}/health`, { signal }).then((r) => r.json()),
);

const auth = await timed("auth", (signal) =>
  fetch(`${base}/auth/demo`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ clientId: 2000000020 }),
    signal,
  }).then((r) => r.json()),
);

const tok = auth.token;
const bal = await timed("balance", (signal) =>
  fetch(`${base}/api/v1/accounts/BY02BPSB30121962750139330010/balance`, {
    headers: {
      authorization: `Bearer ${tok}`,
      "x-request-id": crypto.randomUUID(),
    },
    signal,
  }).then(async (r) => ({ status: r.status, body: await r.json() })),
);

const sess = await timed("session", (signal) =>
  fetch(`${base}/agent/sessions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${tok}`,
      "content-type": "application/json",
    },
    body: "{}",
    signal,
  }).then((r) => r.json()),
);

console.log("SMOKE_DONE", { health: health.status, bal, session: sess.id });

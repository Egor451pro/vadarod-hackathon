#!/usr/bin/env node
const base = process.env.SMOKE_BASE_URL ||
  (process.env.API_DOMAIN ? `https://${process.env.API_DOMAIN}` : "http://localhost:3000");

const url = `${base.replace(/\/$/, "")}/health`;

const res = await fetch(url);
if (!res.ok) {
  console.error(`smoke failed: ${url} → ${res.status}`);
  process.exit(1);
}
const body = await res.json();
if (body.status !== "ok") {
  console.error(`smoke failed: unexpected body`, body);
  process.exit(1);
}
console.log(`smoke ok: ${url}`, body);

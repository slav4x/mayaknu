const assert = require("node:assert/strict");
const {setTimeout: delay} = require("node:timers/promises");
const [mode, index, starts, rounds] = process.argv.slice(2);

async function check(target, kind = "http-status", extra = {}) {
  const started = performance.now();
  const response = await fetch("http://11.207.96.20/api/v1/check", {
    method: "POST",
    headers: {"Content-Type": "application/json", ...extra},
    body: JSON.stringify({kind, target: "http://" + target}),
    signal: AbortSignal.timeout(15000),
  });
  const result = await response.json();
  return {ms: Math.round(performance.now() - started), result, status: response.status,
    retry: Number(response.headers.get("Retry-After"))};
}

async function steady() {
  const timings = [];
  for (let i = 0; i < Number(rounds); i++) {
    await delay(Math.max(0, Number(starts) + i * 6500 - Date.now()));
    const {status, result, ms} = await check("load-" + index + ".example/start");
    assert.equal(status, 200, JSON.stringify(result));
    assert.equal(result.stop, "complete");
    assert.deepEqual(result.steps.map(s => s.status), [301, 200]);
    timings.push(ms);
  }
  return timings;
}

async function capacity() {
  await delay(Math.max(0, Number(starts) - Date.now()));
  // Each client checks three unrelated hosts. Speed has its own per-IP quota.
  const calls = await Promise.all([0, 1, 2].map(n =>
    check(`hold-${index}-${n}.example/hold`, "speed")));
  for (const {status, result} of calls) {
    if (status === 503) assert.equal(result.code, "unavailable");
    else {
      assert.equal(status, 200);
      assert.equal(result.stop, "complete");
      assert.equal(result.steps.at(-1).status, 200);
    }
  }
  return calls.map(call => call.status);
}

function limited(response) {
  assert.equal(response.status, 429);
  assert.equal(response.result.code, "rate_limited");
  assert.ok(response.retry >= 1 && response.retry <= 60);
  return response.retry;
}

async function quotas() {
  const denied = await check("denied.example/final", "speed");
  assert.equal(denied.status, 403);
  assert.equal(denied.result.code, "forbidden");

  const parallel = await Promise.all([0, 1, 2, 3].map(n =>
    check(`sub${n}.shared.example/hold`, "speed")));
  assert.equal(parallel.filter(r => r.result.stop === "complete").length, 3);
  const domainRetry = limited(parallel.find(r => r.status === 429));
  assert.equal(domainRetry, 2);

  // The actual Caddyfile must overwrite a different untrusted client header on each request.
  for (let i = 0; i < 10; i++) {
    const kind = ["http-status", "availability", "redirects"][i % 3];
    const response = await check("quota.example/final", kind, {"X-Real-IP": "192.0.2." + (i + 1)});
    assert.equal(response.result.stop, "complete");
  }
  const groupRetry = limited(await check("quota.example/final", "http-status",
    {"X-Real-IP": "192.0.2.11"}));
  // One blocked, four simultaneous, ten HTTP requests, five speed requests.
  for (let i = 0; i < 5; i++)
    assert.equal((await check("quota.example/final", "speed")).result.stop, "complete");
  const ipRetry = limited(await check("quota.example/final", "dns"));
  return {domainRetry, groupRetry, ipRetry};
}

({steady, capacity, quotas})[mode]().then(result => console.log(JSON.stringify(result)));

# VM node tests and benchmarks

Everything here runs against the nx-built dist output, so build first:

```bash
bun install
bunx nx build vm
```

## Files

| File | What it does |
| --- | --- |
| `vm-node-tests.mjs` | Correctness suite for the worker host-call bridge under Node (`bun run test:node`) |
| `vm-bench.mjs` | Mode comparison with in-process adapters, zero network |
| `sync-reexecution-bench.mjs` | Standalone comparison of all callVm paths with a mocked fetch |
| `sync-reexecution-bench-cached.mjs` | Same benchmark with `cache: { dir, id }` in the callData |
| `local-proxy-bench.mjs` | Real end-to-end: real wasm program, real local data proxy, real upstream, real secp256k1 signature verification. No mocks |

## The cache pitfall

`sync-reexecution-bench.mjs` builds its callData without a `cache` field. Without it, every `callVm` invocation re-meters and recompiles the binary, in every mode. For the 200KB rs-sdk test program that is ~85-130ms of identical work per call, which buries the few ms the execution modes actually differ by. The production executer always passes a cache id (the program hash), so the cached variant is the one that reflects production.

Measured on the same machine, same dist, Node v25.9.0, p50 of the single proxy-fetch scenario:

| Scenario | no cache | with cache |
| --- | --- | --- |
| sync (async gas cost) | 96.2ms | 1.2ms |
| sync (sync gas cost) | 85.2ms | 0.6ms |
| worker reused | 92.2ms | 0.5ms |

Without cache all three are metering benchmarks and the mode differences are noise. With cache the worker is 1.7-2.7x faster than sync on the same workload.

## Benchmarking against a real local data proxy

`local-proxy-bench.mjs` removes every mock: the rs-sdk integration program fetches `http://localhost:5384/proxy/planets/1` through a real [seda-data-proxy](https://github.com/sedaprotocol/seda-data-proxy), which forwards to a real upstream (swapi.info) and signs the response. The adapter verifies the signature the same way the production executer does (keccak over url/method/request-body/response-body hashes, secp256k1 verify against `x-seda-publickey`).

Setup, in a seda-data-proxy checkout (any keypair works):

```bash
cat > config.bench.json <<'EOF'
{
  "routes": [
    {
      "path": "/planets/:planet",
      "upstreamUrl": "https://swapi.info/api/planets/{:planet}",
      "method": "GET"
    }
  ]
}
EOF
DATA_PROXY_CONFIG=config.bench.json bun run ./workspace/data-proxy run \
  --skip-registration-check --disable-proof
```

`--disable-proof` only skips verifying the incoming request proof. Responses are still signed, so the signature verification in the benchmark is real.

Then in this repo:

```bash
bunx nx build vm
node libs/vm/node-tests/local-proxy-bench.mjs   # or bun
```

Knobs: `NO_CACHE=1` reproduces the cache pitfall end-to-end, `ITERS=n` controls iterations, `PROXY_URL` points elsewhere. Scenarios are interleaved per iteration so upstream latency drift hits every mode equally, and iterations that trip the 2s fetch timeout (swapi.info occasionally stalls) are retried.

## How to read the numbers

The single-execution worker saves `(wasm runs avoided) x (one wasm run's duration)`. Each proxy fetch in sync mode costs two extra full executions (one abort/replay for the gas cost host action, one for the fetch itself); `getProxyHttpFetchGasCostSync` removes the first. Everything else (the upstream fetch, the proxy round trip, signature verification) is identical work in every mode.

The rs-sdk test program executes in well under 1ms on Node once the metered module is cached, so against a real proxy there are only ~1-2ms on the table and the modes tie within noise. Bun's sync runs are slower (~4-6ms per run), so Bun shows a visible ~8ms p50 win even for this tiny program. That matches what you should expect from the formula, not a contradiction of it.

The production case has more to save: a candle oracle program's metered run is ~12-20ms, so dropping from 3 runs to 1 recovers ~25-40ms per request, and on top of that sync mode blocks the host event loop for the full duration of every wasm run, which stalls all concurrent batches in the executer. In a 15-minute end-to-end run (5 batches x 22 feeds at 200ms, co-located proxy, production candle-pyth-pro program), worker mode took the executeDr p50 from 102ms to 22ms and p99 from 251ms to 35ms over 22.6k requests. A serial single-call benchmark cannot observe the event loop component at all.

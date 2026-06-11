// Benchmark of callVm execution paths against a real, local SEDA data proxy.
//
// Nothing is mocked. The rs-sdk integration test program performs a real
// proxy_http_fetch to http://localhost:5384/proxy/planets/1, the data proxy
// forwards it to a real upstream (swapi.info), signs the response with its
// secp256k1 key, and the adapter verifies that signature exactly like the
// production executer does (keccak over url/method/request-body/response-body
// hashes, then secp256k1 verify against the x-seda-publickey header).
//
// Setup (in a seda-data-proxy checkout, any keypair works):
//
//   1. Create config.bench.json:
//        {
//          "routes": [
//            {
//              "path": "/planets/:planet",
//              "upstreamUrl": "https://swapi.info/api/planets/{:planet}",
//              "method": "GET"
//            }
//          ]
//        }
//   2. Run it:
//        DATA_PROXY_CONFIG=config.bench.json bun run ./workspace/data-proxy run \
//          --skip-registration-check --disable-proof
//      (--disable-proof skips verifying the incoming request proof; responses
//      are still signed, so the adapter-side verification here is the real thing)
//
// Then, in this repo:
//
//   bunx nx build vm && node libs/vm/node-tests/local-proxy-bench.mjs
//
// Knobs:
//   NO_CACHE=1   drop the callData cache field: every call re-meters and
//                recompiles the binary, in every mode. This is what a
//                benchmark measures when callData has no `cache` entry, and
//                it drowns the re-execution difference (the production
//                executer always passes a cache id).
//   ITERS=n      iterations per scenario (default 15)

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";

const SDK_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const DIST = join(SDK_ROOT, "dist/libs/vm/src");

const { callVm, DataRequestVmAdapter, HttpFetchResponse } = await import(
	pathToFileURL(join(DIST, "index.js"))
);
const { Result } = await import("true-myth");
const { keccak_256: keccak256 } = await import("@noble/hashes/sha3");
const secp256k1 = await import("@noble/secp256k1");

const WORKER_URL = pathToFileURL(join(DIST, "worker.js"));
const PROXY_URL =
	process.env.PROXY_URL ?? "http://localhost:5384/proxy/planets/1";
const NO_CACHE = process.env.NO_CACHE === "1";
const ITERS = Number(process.env.ITERS ?? 15);

const runtime =
	typeof Bun !== "undefined" ? `Bun ${Bun.version}` : `Node ${process.version}`;

const oracleProgram = new Uint8Array(
	readFileSync(
		resolve(
			SDK_ROOT,
			"target/wasm32-wasip1/release-wasm/rs-sdk-integration-tests.wasm",
		),
	),
);

const cacheDir = mkdtempSync(join(tmpdir(), "vm-proxy-bench-"));

// ---------------------------------------------------------------------------
// Real adapter: actual HTTP to the local proxy + real signature verification,
// mirroring the production executer's proxyHttpFetch.
// ---------------------------------------------------------------------------

function verifyProxySignature(action, response) {
	const signatureHex = response.data.headers["x-seda-signature"];
	const publicKeyHex = response.data.headers["x-seda-publickey"];
	assert.ok(signatureHex, "x-seda-signature header missing");
	assert.ok(publicKeyHex, "x-seda-publickey header missing");

	const requestBody = Buffer.from(action.options.body ?? new Uint8Array());
	const message = Buffer.concat([
		keccak256(Buffer.from(action.url)),
		keccak256(Buffer.from(action.options.method.toUpperCase())),
		keccak256(requestBody),
		keccak256(Buffer.from(response.data.bytes)),
	]);
	const messageHash = keccak256(message);

	return secp256k1.verify(
		Buffer.from(signatureHex, "hex"),
		messageHash,
		Buffer.from(publicKeyHex, "hex"),
		{
			lowS: false,
		},
	);
}

class RealProxyAdapter extends DataRequestVmAdapter {
	// Flat-rate gas, answered without a host round trip when sync is enabled.
	// Matches the production FastVmAdapter.
	constructor({ syncGasCost }) {
		super();
		if (syncGasCost) {
			this.getProxyHttpFetchGasCostSync = () => 0n;
		}
	}

	async getProxyHttpFetchGasCost() {
		// Production resolves this from an in-memory proxy registry cache, so the
		// async variant costs an abort/replay but no network.
		return Result.ok(0n);
	}

	async proxyHttpFetch(action) {
		const promise = await this.httpFetch({
			url: action.url,
			options: action.options,
			type: "http-fetch-action",
		});
		const response = HttpFetchResponse.fromPromise(promise);
		if (response.data.status < 200 || response.data.status >= 300) {
			return HttpFetchResponse.createRejectedPromise(
				`proxy fetch failed with status ${response.data.status}`,
			);
		}
		if (!verifyProxySignature(action, response)) {
			return HttpFetchResponse.createRejectedPromise("invalid proxy signature");
		}
		return promise;
	}
}

function makeCallData() {
	const callData = {
		args: [Buffer.from("testProxyHttpFetch").toString("hex")],
		envs: { CHAIN_ID: "seda-1-local" },
		binary: oracleProgram,
		vmMode: "exec",
	};
	if (!NO_CACHE) {
		callData.cache = { dir: cacheDir, id: "proxy-bench" };
	}
	return callData;
}

function assertOk(r) {
	assert.equal(r.exitCode, 0, `vm failed: ${r.stderr || r.resultAsString}`);
	assert.match(r.resultAsString, /Tatooine/);
}

// ---------------------------------------------------------------------------
// Bench harness
// ---------------------------------------------------------------------------

function stats(samples) {
	const sorted = [...samples].sort((a, b) => a - b);
	const at = (q) =>
		sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
	return {
		avg: samples.reduce((a, b) => a + b, 0) / samples.length,
		p50: at(0.5),
		min: sorted[0],
		max: sorted[sorted.length - 1],
	};
}

// Scenarios are interleaved per iteration so that upstream latency drift
// affects every scenario equally instead of biasing whichever block ran
// during a calm window. Upstream hiccups (swapi.info occasionally stalls for
// seconds, tripping the 2s fetch timeout) get retried instead of aborting
// the whole run.
async function runInterleaved(
	scenarios,
	{ warmup = 2, iters = ITERS, maxRetries = 10 } = {},
) {
	for (const s of scenarios) {
		for (let i = 0; i < warmup; i++) await s.fn();
	}

	const samples = new Map(scenarios.map((s) => [s.label, []]));
	let retries = 0;
	for (let i = 0; i < iters; i++) {
		for (const s of scenarios) {
			for (;;) {
				const start = performance.now();
				try {
					await s.fn();
					samples.get(s.label).push(performance.now() - start);
					break;
				} catch (error) {
					retries++;
					if (retries > maxRetries) throw error;
					console.warn(
						`  (retrying "${s.label}" after upstream hiccup: ${error.message.split("\n")[0]})`,
					);
				}
			}
		}
	}

	const results = new Map();
	const fmt = (v) => v.toFixed(1).padStart(7);
	for (const s of scenarios) {
		const st = stats(samples.get(s.label));
		results.set(s.label, st);
		console.log(
			`  ${s.label.padEnd(46)} avg=${fmt(st.avg)}ms  p50=${fmt(st.p50)}ms  min=${fmt(st.min)}ms  max=${fmt(st.max)}ms`,
		);
	}
	if (retries > 0)
		console.log(`  (${retries} iteration(s) retried after upstream hiccups)`);
	return results;
}

// ---------------------------------------------------------------------------
// Sanity: proxy reachable, signature valid
// ---------------------------------------------------------------------------

{
	const probe = await fetch(PROXY_URL);
	assert.equal(
		probe.status,
		200,
		`local proxy not reachable at ${PROXY_URL}, see setup in the file header`,
	);
	assert.ok(
		probe.headers.get("x-seda-signature"),
		"proxy response is not signed",
	);
}

console.log(`runtime: ${runtime}`);
console.log(`proxy:   ${PROXY_URL}`);
console.log(
	`cache:   ${NO_CACHE ? "DISABLED (re-meter + recompile every call)" : "enabled (production behavior)"}\n`,
);

const worker = new Worker(WORKER_URL);

const scenarios = [
	{
		label: "baseline: direct fetch to proxy (no VM)",
		fn: async () => {
			const res = await fetch(PROXY_URL);
			await res.arrayBuffer();
			assert.equal(res.status, 200);
		},
	},
	{
		label: "sync, async gas cost (3 wasm runs + 1 fetch)",
		fn: async () => {
			assertOk(
				await callVm(
					makeCallData(),
					undefined,
					new RealProxyAdapter({ syncGasCost: false }),
					true,
				),
			);
		},
	},
	{
		label: "sync, sync gas cost (2 wasm runs + 1 fetch)",
		fn: async () => {
			assertOk(
				await callVm(
					makeCallData(),
					undefined,
					new RealProxyAdapter({ syncGasCost: true }),
					true,
				),
			);
		},
	},
	{
		label: "worker reused (1 wasm run + 1 fetch)",
		fn: async () => {
			assertOk(
				await callVm(
					makeCallData(),
					worker,
					new RealProxyAdapter({ syncGasCost: false }),
				),
			);
		},
	},
];

const results = await runInterleaved(scenarios);
await worker.terminate();

const rtt = results.get(scenarios[0].label);
console.log("");
const fmt = (v) => v.toFixed(1);
console.log("  vm-side cost (p50 minus proxy rtt p50):");
console.log(
	`    sync, async gas cost: ${fmt(results.get(scenarios[1].label).p50 - rtt.p50)}ms`,
);
console.log(
	`    sync, sync gas cost:  ${fmt(results.get(scenarios[2].label).p50 - rtt.p50)}ms`,
);
console.log(
	`    worker reused:        ${fmt(results.get(scenarios[3].label).p50 - rtt.p50)}ms`,
);

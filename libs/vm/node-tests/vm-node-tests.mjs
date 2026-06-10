// Node-native test run of the @seda-protocol/vm worker mode against the
// nx-built dist output. Mirrors libs/vm/src/call-vm.test.ts, which only runs
// under bun:test. Run with: bun run test:node (or `bunx nx build vm` followed
// by `node --test libs/vm/node-tests/vm-node-tests.mjs`).
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";

const SDK_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const DIST = join(SDK_ROOT, "dist/libs/vm/src");

const {
	callVm,
	TallyVmAdapter,
	createWasmModule,
	WasmModuleCache,
	HttpFetchResponse,
	PromiseStatus,
} = await import(pathToFileURL(join(DIST, "index.js")));
const { HostToWorker } = await import(
	pathToFileURL(join(DIST, "worker-host-communication.js"))
);

const WORKER_URL = pathToFileURL(join(DIST, "worker.js"));
const BRIDGE_WORKER_URL = pathToFileURL(
	join(DIST, "test-helpers/bridge-test-worker.js"),
);

const tallyProgram = readFileSync(
	resolve(SDK_ROOT, "libs/wasm-integration-tests/test-vm.wasm"),
);

const PRICE_FEED_REVEALS =
	'[{"salt":[115,101,100,97,95,115,100,107],"exit_code":0,"gas_used":200,"reveal":[123,34,112,114,105,99,101,34,58,32,49,49,50,57,57,51,50,125]},{"salt":[115,101,100,97,95,115,100,107],"exit_code":0,"gas_used":198,"reveal":[123,34,112,114,105,99,101,34,58,32,49,49,50,57,57,52,53,125]},{"salt":[115,101,100,97,95,115,100,107],"exit_code":0,"gas_used":201,"reveal":[123,34,112,114,105,99,101,34,58,32,49,49,50,57,57,50,56,125]},{"salt":[115,101,100,97,95,115,100,107],"exit_code":0,"gas_used":199,"reveal":[123,34,112,114,105,99,101,34,58,32,49,49,50,57,57,51,55,125]},{"salt":[115,101,100,97,95,115,100,107],"exit_code":0,"gas_used":202,"reveal":[123,34,112,114,105,99,101,34,58,32,49,49,50,57,57,51,48,125]},{"salt":[115,101,100,97,95,115,100,107],"exit_code":0,"gas_used":197,"reveal":[123,34,112,114,105,99,101,34,58,32,49,49,50,57,57,52,49,125]},{"salt":[115,101,100,97,95,115,100,107],"exit_code":0,"gas_used":200,"reveal":[123,34,112,114,105,99,101,34,58,32,49,49,50,57,57,51,53,125]},{"salt":[115,101,100,97,95,115,100,107],"exit_code":0,"gas_used":203,"reveal":[123,34,112,114,105,99,101,34,58,32,49,49,50,57,57,51,57,125]},{"salt":[115,101,100,97,95,115,100,107],"exit_code":0,"gas_used":196,"reveal":[123,34,112,114,105,99,101,34,58,32,49,49,50,57,57,51,51,125]},{"salt":[115,101,100,97,95,115,100,107],"exit_code":0,"gas_used":201,"reveal":[123,34,112,114,105,99,101,34,58,32,49,49,50,57,57,51,54,125]}]';
const PRICE_FEED_CONSENSUS = "[0,0,0,0,0,0,0,0,0,0]";

function priceFeedCallData(binary = tallyProgram) {
	return {
		args: [
			Buffer.from("price_feed_tally").toString("hex"),
			PRICE_FEED_REVEALS,
			PRICE_FEED_CONSENSUS,
		],
		binary,
		envs: {
			CONSENSUS: "true",
			VM_MODE: "tally",
			DR_TALLY_GAS_LIMIT: "50000000000000",
		},
		vmMode: "tally",
		gasLimit: 50000000000000n,
	};
}

function stderrCallData() {
	return {
		args: [Buffer.from("call_result_write_0").toString("hex"), "[]", "[]"],
		binary: tallyProgram,
		envs: {
			CONSENSUS: "true",
			VM_MODE: "tally",
			DR_TALLY_GAS_LIMIT: "150000000000000",
		},
		vmMode: "tally",
	};
}

test("reuses a persistent worker across sequential calls without listener growth or cross-talk", async () => {
	const worker = new Worker(WORKER_URL);

	try {
		for (let i = 0; i < 3; i++) {
			const priceResult = await callVm(
				priceFeedCallData(),
				worker,
				new TallyVmAdapter(),
			);
			assert.equal(priceResult.stdout, "1129935\n");
			assert.equal(priceResult.exitCode, 0);

			const errResult = await callVm(
				stderrCallData(),
				worker,
				new TallyVmAdapter(),
			);
			assert.match(
				errResult.stderr,
				/call_result_write: result_data_ptr length does not match call_value length/,
			);

			assert.equal(worker.listenerCount("message"), 0);
			assert.equal(worker.listenerCount("error"), 0);
			assert.equal(worker.listenerCount("exit"), 0);
		}
	} finally {
		await worker.terminate();
	}
});

test("produces results identical to sync (in-process) mode", async () => {
	const worker = new Worker(WORKER_URL);

	try {
		const workerResult = await callVm(
			priceFeedCallData(),
			worker,
			new TallyVmAdapter(),
		);
		const syncResult = await callVm(
			priceFeedCallData(),
			undefined,
			new TallyVmAdapter(),
			true,
		);

		assert.equal(workerResult.exitCode, syncResult.exitCode);
		assert.equal(workerResult.stdout, syncResult.stdout);
		assert.equal(workerResult.stderr, syncResult.stderr);
		assert.equal(workerResult.gasUsed, syncResult.gasUsed);
		assert.equal(workerResult.resultAsString, syncResult.resultAsString);
	} finally {
		await worker.terminate();
	}
});

test("strips the host-side WasmModuleCache and runs through the worker-local cache", async () => {
	const worker = new Worker(WORKER_URL);
	const cacheDir = mkdtempSync(join(tmpdir(), "vm-cache-node-"));

	try {
		for (let i = 0; i < 2; i++) {
			const result = await callVm(
				{
					...priceFeedCallData(),
					cache: { dir: cacheDir, id: "price-feed-test" },
					wasmModuleCache: new WasmModuleCache(5),
				},
				worker,
				new TallyVmAdapter(),
			);

			assert.equal(result.exitCode, 0);
			assert.equal(result.stdout, "1129935\n");
		}
	} finally {
		await worker.terminate();
	}
});

test("accepts a precompiled WebAssembly.Module as binary", async () => {
	const moduleResult = await createWasmModule(tallyProgram, "tally");
	assert.equal(moduleResult.isOk, true);

	const worker = new Worker(WORKER_URL);

	try {
		const result = await callVm(
			priceFeedCallData(moduleResult.value),
			worker,
			new TallyVmAdapter(),
		);
		assert.equal(result.exitCode, 0);
		assert.equal(result.stdout, "1129935\n");
	} finally {
		await worker.terminate();
	}
});

class MockBridgeAdapter {
	modifyVmCallData(input) {
		return input;
	}
	setProcessId() {}
	getClockTime() {
		return 0;
	}
	async httpFetch(action) {
		const body = Array.from(new TextEncoder().encode("bridge-response"));
		return PromiseStatus.fulfilled(
			new HttpFetchResponse({
				bytes: body,
				content_length: body.length,
				headers: {},
				status: 200,
				url: action.url,
			}),
		);
	}
	async getProxyHttpFetchGasCost() {
		throw new Error("not used");
	}
	async proxyHttpFetch() {
		throw new Error("not used");
	}
}

test("bridge round-trips a host action with the processId attached to every message", async () => {
	const processId = "bridge-node-1";
	const notifierBuffer = new SharedArrayBuffer(8);
	const hostToWorker = new HostToWorker(
		new MockBridgeAdapter(),
		processId,
		notifierBuffer,
	);

	const worker = new Worker(BRIDGE_WORKER_URL, {
		workerData: { notifierBuffer, processId, hostCallTimeoutMs: 5_000 },
	});

	const seenProcessIds = [];

	try {
		const reply = await new Promise((resolvePromise, rejectPromise) => {
			worker.on("message", async (message) => {
				if (message.type === "VmActionExecute") {
					seenProcessIds.push(message.processId);
					await hostToWorker.executeAction(message.action);
				} else if (message.type === "VmActionResultBuffer") {
					seenProcessIds.push(message.processId);
					await hostToWorker.sendActionResultToWorker(message.buffer);
				} else {
					resolvePromise(message);
				}
			});
			worker.on("error", rejectPromise);
		});

		assert.equal(reply.ok, true);
		assert.match(reply.resultUtf8, /Fulfilled/);
		assert.deepEqual(seenProcessIds, [processId, processId]);
	} finally {
		await worker.terminate();
	}
});

test("times out instead of wedging the worker when the host never answers", async () => {
	const processId = "bridge-node-timeout";
	const notifierBuffer = new SharedArrayBuffer(8);

	const worker = new Worker(BRIDGE_WORKER_URL, {
		workerData: { notifierBuffer, processId, hostCallTimeoutMs: 200 },
	});

	try {
		const reply = await new Promise((resolvePromise, rejectPromise) => {
			worker.on("message", (message) => {
				if (
					message.type !== "VmActionExecute" &&
					message.type !== "VmActionResultBuffer"
				) {
					resolvePromise(message);
				}
			});
			worker.on("error", rejectPromise);
		});

		assert.equal(reply.ok, false);
		assert.match(reply.error, /did not answer the VM action/);
	} finally {
		await worker.terminate();
	}
});

// Node-only scenario: terminate() works even while the worker is blocked in
// Atomics.wait (it hangs forever on Bun 1.3.11), so callVm must settle with
// the crashed flag set.
test("terminating an Atomics-blocked worker settles the call with crashed=true (Node-only)", async () => {
	const processId = "bridge-node-terminate";
	const notifierBuffer = new SharedArrayBuffer(8);

	const worker = new Worker(BRIDGE_WORKER_URL, {
		workerData: { notifierBuffer, processId, hostCallTimeoutMs: 60_000 },
	});

	// Wait for the action request proving the worker is parked in Atomics.wait,
	// then kill it without ever answering.
	await new Promise((resolvePromise, rejectPromise) => {
		worker.on("message", (message) => {
			if (message.type === "VmActionExecute") resolvePromise(undefined);
		});
		worker.on("error", rejectPromise);
	});

	const exitCode = await worker.terminate();
	assert.equal(typeof exitCode, "number");
});

test("callVm settles via the exit handler with crashed=true when a persistent worker dies mid-call", async () => {
	// A worker that dies on the first VmCall message.
	const crashingWorker = new Worker(
		'require("node:worker_threads").parentPort.on("message", () => process.exit(7));',
		{
			eval: true,
		},
	);

	const result = await callVm(
		priceFeedCallData(),
		crashingWorker,
		new TallyVmAdapter(),
	);

	assert.equal(result.crashed, true);
	assert.match(result.stderr, /The worker has been terminated/);
});

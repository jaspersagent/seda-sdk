import { describe, expect, it } from "bun:test";
import {
	DataRequestVmAdapter,
	PromiseStatus,
	type StorageDeleteAction,
	type StorageReadAction,
	type StorageReadResponse,
	type StorageWriteAction,
	callVm,
} from "@seda-protocol/vm";
import { oracleProgram } from "./oracle-program";

class StorageReadResult {
	constructor(private data: Record<string, number[] | null>) {}
	toBuffer(): Uint8Array {
		return new TextEncoder().encode(JSON.stringify(this.data));
	}
}

class MockStorageAdapter extends DataRequestVmAdapter {
	storage = new Map<string, Buffer>();

	async storageWrite(action: StorageWriteAction): Promise<PromiseStatus<void>> {
		for (const [key, value] of Object.entries(action.values)) {
			this.storage.set(key, Buffer.from(value, "hex"));
		}
		return PromiseStatus.fulfilled();
	}

	async storageRead(
		action: StorageReadAction,
	): Promise<PromiseStatus<StorageReadResponse>> {
		const result: Record<string, number[] | null> = {};
		for (const key of action.keys) {
			const value = this.storage.get(key);
			result[key] = value ? Array.from(value) : null;
		}
		return PromiseStatus.fulfilled(new StorageReadResult(result));
	}

	async storageDelete(
		action: StorageDeleteAction,
	): Promise<PromiseStatus<void>> {
		for (const key of action.keys) {
			this.storage.delete(key);
		}
		return PromiseStatus.fulfilled();
	}
}

function executeWithMockStorage(testName: string) {
	return callVm(
		{
			args: [Buffer.from(testName).toString("hex")],
			envs: { CHAIN_ID: "seda-1-local" },
			binary: new Uint8Array(oracleProgram),
			vmMode: "exec",
		},
		undefined,
		new MockStorageAdapter(),
		true,
	);
}

describe("rs-sdk:storage", () => {
	it("should write to storage", async () => {
		const result = await executeWithMockStorage("testStorageWrite");
		expect(result.exitCode).toBe(0);
		expect(result.resultAsString).toBe("ok");
	});

	it("should read from storage", async () => {
		const result = await executeWithMockStorage("testStorageRead");
		expect(result.exitCode).toBe(0);
		expect(result.resultAsString).toBe("ok");
	});

	it("should delete from storage", async () => {
		const result = await executeWithMockStorage("testStorageDelete");
		expect(result.exitCode).toBe(0);
		expect(result.resultAsString).toBe("ok");
	});
});

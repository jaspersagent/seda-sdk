import { CallType, type GasMeter } from "../../metering.js";
import { extractFunctionFromImportValue } from "../import-utils.js";

export function fd_write(
	gasMeter: GasMeter,
	importValue: WebAssembly.ImportValue,
	fd: number,
	iovs: number,
	iovs_len: number,
	nwritten: number,
) {
	gasMeter.applyGasCost(CallType.FdWrite, BigInt(iovs_len));
	const func = extractFunctionFromImportValue("fd_write", importValue);
	return func(fd, iovs, iovs_len, nwritten);
}

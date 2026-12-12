export const keep = <T extends number>(value: T): T => value;
export function select<T extends Date, U extends T>(value: U) {
	return value;
}

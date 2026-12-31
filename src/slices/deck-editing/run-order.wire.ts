/** 첫 발표의 원본 정지 자리 번호는 주소의 at과 한 쌍이다. 장 이동 뒤에도 같은 id와 진행도로 돌아간다. */
export type RunOrder = [id: string, start: number, ...beats: number[]][];

export function readOrder(text: string): RunOrder | null {
	if (!text || text.length > 10_000 || new URLSearchParams({ order: text }).toString().length > 10_000) return null;
	let raw: unknown;
	try { raw = JSON.parse(text); } catch { return null; }
	if (!Array.isArray(raw) || !raw.length) return null;
	const ids = new Set<string>();
	const stops = new Set<number>();
	const result: RunOrder = [];
	for (const row of raw) {
		if (!Array.isArray(row)) return null;
		const [id, start, ...beats] = row;
		if (typeof id !== 'string' || !id.trim() || !id.isWellFormed() || ids.has(id) ||
			!Number.isSafeInteger(start) || start < 0 || start > 1_000_000 ||
			beats.some((at, i) => typeof at !== 'number' || at <= (beats[i - 1] ?? 0) || at > 1)) return null;
		ids.add(id);
		for (let i = start; i <= start + beats.length; i++) {
			if (stops.has(i)) return null;
			stops.add(i);
		}
		result.push([id, start, ...beats]);
	}
	return result;
}

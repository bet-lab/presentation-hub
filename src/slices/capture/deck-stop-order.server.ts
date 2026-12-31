// 덱 검사가 문서(구간)마다 정지 자리를 그리는 차례. 실패한 뒤 어디부터 잇고 언제 그만둘지 정한다.
import type { BodyResultJson, TextSizesJson } from './ports.ts';

/** 잇달아 이만큼 실패하면 그만둔다. 덱 전체에 걸친 문제라면 자리마다 한도까지 기다리게 된다 */
const IN_A_ROW = 3;

export type MissingJson = { segment: number | null; item: number | null; font: string | null };

/**
 * 그려 본 자리마다의 결과. findings 는 넘친 곳, missing 은 걸지 못한 덧씌운 값이다. unmigrated 는 장면 대신 놓인 안내 상자의 글이고,
 * 그때는 넘친 곳과 걸지 못한 값을 적지 않는다. body 는 쏠림을 잰 빈자리, clearance 는 부제 아래 간격이나 제외 사유, type 은 글의 크기다
 */
export type DeckStopJson = { at: number } & (
	({ ok: true; findings: string[]; missing: MissingJson[]; unmigrated?: string; type?: TextSizesJson } & Partial<BodyResultJson>)
	| { ok: false; message: string }
);

/** 문서를 한 번 열어 자리를 차례로 그린 결과. drawn 은 그린 자리이고, 실패한 자리를 모르면 stop 이 null 이다 */
export type DrawAttempt = { drawn: DeckStopJson[]; failure: { stop: number | null; message: string } | null };

type Attempt = (indices: readonly number[]) => Promise<DrawAttempt>;

/** 문서 하나. 실패한 자리 다음부터 새로 열어 잇고, 세 자리가 잇달아 실패하면 그만둔다 */
async function drawDocument(indices: readonly number[], attempt: Attempt): Promise<DeckStopJson[]> {
	const done: DeckStopJson[] = [];
	let left = indices;
	let failures = 0;
	while (left.length > 0 && failures < IN_A_ROW) {
		const { drawn, failure } = await attempt(left);
		if (failure === null) return [...done, ...drawn];
		// 남은 자리의 실패가 아니면 문서를 여는 단계의 실패다. 첫 시도라면 첫 자리(도착)의 것이고, 다시 연 문서가 또 그러면 끝낸다
		const at = left.find((index) => index === failure.stop) ?? (done.length === 0 ? left[0] : undefined);
		if (at === undefined) break;
		const before = drawn.filter((stop) => stop.at < at);
		done.push(...before, { at, ok: false, message: failure.message });
		failures = before.length > 0 ? 1 : failures + 1;
		left = left.filter((index) => index > at);
	}
	return done;
}

/** 문서를 차례로 그린다. 문서 셋이 잇달아 한 자리도 그리지 못하면 남은 문서는 열지 않는다 */
export async function drawInOrder(
	documents: readonly (readonly number[])[],
	attempt: (document: number, indices: readonly number[]) => Promise<DrawAttempt>
): Promise<DeckStopJson[]> {
	const done: DeckStopJson[] = [];
	let blank = 0;
	for (const [document, indices] of documents.entries()) {
		const results = await drawDocument(indices, (left) => attempt(document, left));
		done.push(...results);
		blank = results.some((stop) => stop.ok) ? 0 : blank + 1;
		if (blank === IN_A_ROW) break;
	}
	return done;
}

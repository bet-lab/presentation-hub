/** timeline의 자리별 구간과 서버가 보존하는 판정 JSON의 계약. 설치된 브라우저가 없어도 취소와 종료를 확인한다. */
import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { createBakeVerifier, type BakeVerifier } from '../../src/slices/capture/index.server.ts';
import { readDeckList, type DeckBakeJson } from '../../src/slices/deck-catalog/list.wire.ts';
import { bakeStatus, type BakeStatusJson, type LiveVerifier } from '../../src/slices/stage-build/index.server.ts';
import { expandDeck, type SegmentPlanJson, type TimelineJson } from '../../src/slices/timeline/index.ts';

/** 서버가 검증기로 넘기는 형식과 받는 기록을 독립적으로 고정한다. */
type Input = {
	url: string; htmlPath: string | null; zipPath: string; diagnosticsDir: string;
	canvas: { w: number; h: number }; segmentIds: SegmentPlanJson['id'][];
};
type Version = { engine: 'chromium' | 'webkit'; browser: string; comparator: string };
type Check = {
	format: 'hub' | 'inline' | 'folder'; stop: number; segmentId: string;
	phase: 'repaint' | 'compare'; pixels: number; channel: number;
};
type Failure = {
	format: Check['format']; stop: number | null; segmentId: string | null;
	phase: Check['phase'] | 'archive' | 'archive-io' | 'open' | 'count' | 'ready' | 'request' | 'media' | 'font' | 'capture';
	message: string; pixels: number | null; channel: number | null; evidence: string | null;
};
type Stored = { version: Version; ok: boolean; checks: Check[]; failures: Failure[] };
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

const service: Same<LiveVerifier, BakeVerifier> = true;
const accepted: Same<Input, Parameters<BakeVerifier['compare']>[0]> = true;
const recorded: Same<Stored, Awaited<ReturnType<BakeVerifier['compare']>>> = true;
const versioned: Same<Version, Awaited<ReturnType<BakeVerifier['version']>>> = true;

/** 초 단위 기준 시각이 같은 여러 자리도 펼친 차례대로 각각 보낸다. */
function input(timeline: TimelineJson): Input {
	return {
		url: 'http://127.0.0.1/decks/nine-stops/capture', htmlPath: '/deck.html', zipPath: '/deck.zip', diagnosticsDir: '/diagnostics',
		canvas: timeline.canvas, segmentIds: timeline.stops.map(({ segment }) => {
			const plan = timeline.segments[segment];
			if (!plan) throw new Error('구간 없는 정지 자리');
			return plan.id;
		})
	};
}

it('시각이 같은 자리도 각각 구간 id를 받고 취소·종료된 검증은 판정을 내지 않는다', async () => {
	expect([service, accepted, recorded, versioned]).toEqual([true, true, true, true]);
	const deck = await readFile(new URL('./decks/accept/nine-stops.json', import.meta.url), 'utf8');
	const scenes = await readFile(new URL('./decks/scenes.json', import.meta.url), 'utf8');
	const timeline = expandDeck(JSON.parse(deck), JSON.parse(scenes));
	if (!('stops' in timeline)) throw new Error('계약 덱이 거절됐다');
	const req = input(timeline);
	expect(req.segmentIds).toEqual(['river-a', 'river-a', 'river-a', 'river-a', 'quote', 'rain', 'river-b', 'river-b', 'river-b']);
	const verifier = createBakeVerifier('webkit');
	const reason = new Error('덱 변경');
	await expect(verifier.compare(req, AbortSignal.abort(reason))).rejects.toBe(reason);
	await verifier.close();
	await verifier.close();
	await expect(verifier.compare(req)).rejects.toMatchObject({ name: 'AbortError' });
	await expect(verifier.version()).rejects.toMatchObject({ name: 'AbortError' });
});

it('완료 기록에서 공개 판정만 추린다. 같은 실패 번호를 합쳐 1부터 오름차순으로 보내고 잘못된 번호는 거절한다', () => {
	const compatible: Same<BakeStatusJson, DeckBakeJson> = true;
	expect(compatible).toBe(true);
	function result(hasPlaceholder: boolean, stops: (number | null)[], sourceIndices?: number[], firstPage?: number) {
		return bakeStatus({
			schema: 1, id: 'demo', inputHash: 'source', segmentIds: ['one', 'two', 'three'], htmlHash: 'private', zipHash: 'private',
			verdict: {
				hasPlaceholder,
				comparison: {
					ok: !stops.length, version: { engine: 'webkit', browser: 'private', comparator: 'private' }, checks: [],
					failures: stops.map((stop) => ({
						format: 'folder', phase: 'compare', message: 'private', evidence: '/private', stop,
						segmentId: stop === null ? null : 'private', pixels: 1, channel: 1
					}))
				}
			}
		}, sourceIndices, firstPage);
	}
	expect(result(false, [1], [0, 2, 3]).places?.[0].label).toBe('3번 슬라이드');
	expect(result(false, [1], [0, 2, 3], 11).places?.[0].label).toBe('12번 슬라이드');
	const failed = result(true, [2, 0, 2, null]);
	expect(failed).toEqual({ state: 'failed', different: [1, 3], input: 'source', places: [
		{ reason: 'different', segment: 'one', beat: 0, label: '1번 슬라이드' },
		{ reason: 'different', segment: 'three', beat: 0, label: '3번 슬라이드' }
	] });
	expect(result(true, [])).toEqual({ state: 'placeholder', different: [], input: 'source' });
	expect(result(false, [])).toEqual({ state: 'ready', different: [], input: 'source' });
	const list = (different: number[]) => readDeckList({
		revision: 'r', generation: null, unreadable: [],
		decks: [{ id: 'demo', title: '덱', theme: 'ink', segmentCount: 3, warnings: [], canvas: { w: 1280, h: 720 }, bake: { ...failed, different } }]
	});
	expect(list(failed.different)?.decks[0]?.bake).toEqual(failed);
	for (const wrong of [[0], [-1], [2, 1], [1, 1], [1.5]]) expect(list(wrong)).toBeNull();
});

it('촬영 실패와 실제 차이를 나누고 같은 자리의 일부 형식에서만 차이를 확인해도 번호는 한 번만 보낸다', () => {
	const segmentIds = ['one', 'two', 'two', 'four'];
	const failure = (phase: Failure['phase'], stop: number | null): Failure => ({
		phase, stop, segmentId: stop === null ? null : segmentIds[stop] ?? null, format: 'inline', message: 'private',
		pixels: null, channel: null, evidence: null
	});
	const status = bakeStatus({
		schema: 1, id: 'demo', inputHash: 'source', segmentIds, htmlHash: 'private', zipHash: 'private',
		verdict: {
			hasPlaceholder: false,
			comparison: {
				ok: false, version: { engine: 'webkit', browser: 'private', comparator: 'private' }, checks: [],
				failures: [
					failure('open', null), failure('ready', 3), failure('media', 3), failure('font', 0),
					failure('request', 1), failure('capture', 0),
					{ ...failure('repaint', 2), pixels: 1, channel: 5, evidence: 'private' },
					{ ...failure('compare', 1), format: 'folder', pixels: 1, channel: 1, evidence: 'private' }
				]
			}
		}
	});
	expect(status).toEqual({ state: 'failed', different: [2, 3], unchecked: [1, 4], input: 'source', places: [
		{ reason: 'different', segment: 'two', beat: 0, label: '2번 슬라이드의 1·2번째 장면' },
		{ reason: 'unchecked', segment: 'one', beat: 0, label: '1번 슬라이드' },
		{ reason: 'unchecked', segment: 'four', beat: 0, label: '3번 슬라이드' }
	] });
	const deck = { id: 'demo', title: '덱', theme: 'ink', segmentCount: 4, warnings: [], canvas: { w: 1280, h: 720 }, bake: status };
	expect(readDeckList({ decks: [deck], unreadable: [] })?.decks[0]?.bake).toEqual(status);
});

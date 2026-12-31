/** show와 wait가 공통으로 쓰는 설명에서 예시, 라이브 원본과 고칠 장소를 구분한다. */
import { expect, it } from 'vitest';
import { describeRequest, type RequestReadPorts, type Row } from './command-requests.server.ts';

const canvas = { w: 1280, h: 720 };
const region = { x: 11, y: 15, w: 10, h: 7 };
const object = { name: '글', from: '/title', data: { text: '제목' }, code: { file: 'scenes/talk/Scene.svelte', line: 3 } };
const revision = 'a'.repeat(40);
const segment = { id: 'opening', scene: 'talk', props: { title: '제목' }, beats: [] };
const id = 'ee3c728d-493a-4828-86ae-9865f13a3504';
const request = { id, text: '바꿔 주세요.', at: '2026-12-29T00:00:00Z', status: 'open' };
const ports: RequestReadPorts = {
	folder: async () => ({ rows: [], requests: [] }), readDeckShape: () => ({ ok: false }), formatReference: () => 'theme:paper',
	latestAsk: () => null, segmentTitle: () => '제목', scanScenes: async () => ({ ok: false }),
	hubScenes: '', markName: (n) => String.fromCodePoint(0x245f + n)
};

it('라이브와 실험 쪽의 번호·자료·코드와 각기 다른 크기, 라이브의 커밋을 적는다', async () => {
	const target = {
		segment: segment.id, marks: [{ n: 1, region, object }],
		reference: { segment: segment.id, revision, beat: 0.7, canvas: { w: 1280, h: 800 }, marks: [{ n: 2, region, object }] }
	};
	const row: Row = {
		revision: 'b'.repeat(64), deck: 'demo', file: `decks/demo/requests/${id}.json`, id, request: { ...request, target }, issues: [],
		place: { id: segment.id, number: 1, stop: 0, beat: null, region: null, segment }, opened: { canvas, segments: [segment] }
	};
	const { lines, json } = await describeRequest(row, '', ports);
	expect(lines).toEqual(expect.arrayContaining([
		expect.stringContaining('수정 ① · 글 · 자료 {"text":"제목"} · 덱의 자리 props/title · 코드 scenes/talk/Scene.svelte:3'),
		expect.stringContaining('참고 ② · 글 · 자료 {"text":"제목"} · 라이브의 자리 props/title · 코드 scenes/talk/Scene.svelte:3'),
		expect.stringMatching(/참고 ② 영역.*1280×800/), expect.stringMatching(/수정 ① 영역.*1280×720/),
		expect.stringContaining(`라이브 참고 · opening · 진행도 0.7 · 커밋 ${revision}`)
	]));
	expect(json).toMatchObject({ target, segment: { canvas } });
});

it('테마는 원래 주소로 부르고 선택한 견본과 예시 위치를 명시한다', async () => {
	const target = { theme: 'paper', focus: { canvas, scene: 'talk', progress: 0, picture: 'demo/1', marks: [{ n: 3, region, object }] } };
	const row: Row = { revision: 'b'.repeat(64), deck: null, file: `library/requests/${id}.json`, id, request: { ...request, target }, issues: [], place: null, opened: null };
	const { lines, json } = await describeRequest(row, '', ports);
	expect(lines).toEqual(expect.arrayContaining(['대상 · theme:paper', expect.stringMatching(/테마.*demo\/1.*talk.*진행도 0/),
		expect.stringMatching(/③ · 글.*예시의 자리 props\/title.*Scene.svelte:3/)]));
	expect(json).toMatchObject({ address: 'theme:paper', target });
});

it('원본이 바뀐 자리에는 원래 좌표만 남기고 현재 장면 좌표로 환산하지 않는다', async () => {
	const slide = { ...segment, canvas: { w: 1280, h: 800 } };
	const file = `decks/demo/requests/${id}.json`;
	const message = '원본이 바뀌었습니다. 위치만 보고 수정하지 마세요.';
	const row: Row = {
		revision: 'b'.repeat(64), deck: 'demo', file, id, request: { ...request, target: { segment: segment.id, region, object } },
		issues: [{ file, path: '/target/object/from', rule: 'request-target', message }],
		place: { id: segment.id, number: 1, stop: 0, beat: null, region, segment: slide }, opened: { canvas, segments: [slide] }
	};
	const { lines, json } = await describeRequest(row, '', ports);
	expect(lines.join('\n')).toContain(message);
	expect(lines.join('\n')).not.toContain('장면 안의 영역');
	expect(json).toMatchObject({ target: { region, object }, segment: { region: null }, issues: row.issues });
});

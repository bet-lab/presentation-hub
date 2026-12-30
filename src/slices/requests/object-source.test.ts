/** 편집기에서 고른 축의 원문과 그림을 눌러 얻은 축 이름을 저장할 때까지 같은 기준으로 검사한다. */
import { expect, it } from 'vitest';
import { pinIssue } from './pin.client.ts';
import { openRequests } from './save.server.ts';

const file = 'decks/talk/requests/ee3c728d-493a-4828-86ae-9865f13a3504.json';
const region = { x: 300, y: 200, w: 160, h: 32 };

it.each([
	['온도', '°C', '온도', true],
	['온도', '°C', '온도 (°C)', true],
	['온도', '', '온도', true],
	['기온', '°C', '온도', false],
	['기온', '°C', '온도 (°C)', false],
	['온도', '°F', '온도 (°C)', false],
	['온도', '', '온도 (°C)', false],
	['온도\n평균', '°C', '온도', false],
	['', '°C', '(°C)', false]
] as const)('세로축 이름 %j, 단위 %j에서 고른 %j의 저장 가능 여부는 %s', async (yName, unit, text, accepted) => {
	const segment = { id: 'plot', scene: 'chart', beats: [], props: { yName, unit } };
	const deck = { id: 'talk', canvas: { w: 1280, h: 720 }, segments: [segment] };
	const generation = { id: 'v1', sceneMetas: { scenes: [{ id: 'chart' }] } };
	const view = { deck, segment, target: { segment: segment.id, beat: 0 }, generation, preview: null, savedTag: null };
	const object = { name: '글', from: '/yName', data: { text } };
	const target = { segment: segment.id, marks: [{ n: 1, region, object }] };
	const requests = await openRequests(null, [], {
		readRequestCatalog: async () => ({ workspace: null, decks: [deck], scenes: ['chart'], items: [], sets: [], themes: [] })
	});
	const saved = requests.change(file, { target, text: '① 키우기' });
	expect(pinIssue(view, target) === null).toBe(accepted);
	if (accepted) expect(saved).toMatchObject({ ok: true, request: { target } });
	else expect(saved).toMatchObject({ ok: false, issues: [{ path: '/target/marks/0/object/from' }] });
});

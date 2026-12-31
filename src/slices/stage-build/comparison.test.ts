/** /stops 응답이 timeline.stops 의 0-기준 segment 로 슬라이드별 실제 장면 수(slideStops)를 계산해 싣는지 검증한다. */
import { expect, it } from 'vitest';
import { comparisonResponse, type ComparisonPorts } from './comparison.server.ts';
import type { GenerationsJson, OpenedDeckJson } from './generation.wire.ts';
import { withCaptureTheme } from './serve.server.ts';

const GEN_ID = 'a'.repeat(16);

const generations: GenerationsJson = {
	generation: {
		dir: '/cache/gen',
		themeErrors: [],
		manifest: {
			id: GEN_ID,
			player: { html: '', js: '', css: [] },
			scenes: {},
			themes: { default: { css: '', fonts: [] } }
		}
	},
	lastBuild: { ok: true, generation: GEN_ID, themeErrors: [] }
};

function openedDeck(title: string, segments: number[], type?: { font: string }): OpenedDeckJson {
	return {
		ok: true,
		deck: {
			title,
			theme: 'default',
			segments,
			...(type ? { type } : {})
		},
		warnings: []
	};
}

function portsFor(segments: number[], { title = '테스트 덱', dropped = [], type }: { title?: string; dropped?: string[]; type?: { font: string } } = {}): ComparisonPorts {
	const stops = segments.map((segment, index) => ({ segment, progress: index === 0 ? 0 : 1, at: index, pageFrame: null }));
	const opened = openedDeck(title, segments, type);
	return {
		open: async () => ({ opened, derived: [] }),
		openVersion: async () => ({ opened, derived: [], dropped }),
		specimen: () => opened,
		expand: () => ({
			canvas: { w: 1280, h: 720 },
			...(type ? { type } : {}),
			segments: [],
			stops
		})
	};
}

it('내용 덱 /stops 응답이 기존 필드를 유지한 채 0-기준 segment 로 슬라이드별 실제 장면 수(slideStops)를 싣는다', async () => {
	// 9장·11장면: 3번 슬라이드(index 2)에 기본 장면 + 멈춤점 2개 = 3장면
	const segments = [0, 1, 2, 2, 2, 3, 4, 5, 6, 7, 8];
	const response = await comparisonResponse(generations, 'pages', new URLSearchParams(), 'stops', portsFor(segments, {
		title: '세포 자동자를 알린 세 편의 글',
		type: { font: 'sans' }
	}));
	expect(response.status).toBe(200);
	expect(response.headers.get('cache-control')).toBe('no-store');
	const body = await response.json();
	expect(body).toMatchObject({
		title: '세포 자동자를 알린 세 편의 글',
		canvas: { w: 1280, h: 720 },
		stops: 11,
		slideStops: [1, 1, 3, 1, 1, 1, 1, 1, 1],
		generation: GEN_ID,
		dropped: [],
		withoutType: true
	});
	expect(body.input).toMatch(/^[0-9a-f]{64}$/);
});

it('총 장면 수가 같고 슬라이드별 분포만 다른 두 판은 서로 다른 slideStops 와 comparison input 을 낸다', async () => {
	const first = await (await comparisonResponse(
		generations, 'pages', new URLSearchParams(), 'stops', portsFor([0, 1, 2, 2, 2, 3, 4, 5, 6, 7, 8])
	)).json();
	const second = await (await comparisonResponse(
		generations, 'pages', new URLSearchParams(), 'stops', portsFor([0, 1, 2, 3, 4, 4, 4, 5, 6, 7, 8])
	)).json();
	expect(first.stops).toBe(11);
	expect(second.stops).toBe(11);
	expect(first.slideStops).toEqual([1, 1, 3, 1, 1, 1, 1, 1, 1]);
	expect(second.slideStops).toEqual([1, 1, 1, 1, 3, 1, 1, 1, 1]);
	expect(first.input).not.toBe(second.input);
});

it('견본 덱(id=null)과 지난 판(at)·빈 정지 자리도 같은 경로로 slideStops 를 계산한다', async () => {
	const specimen = await (await comparisonResponse(
		generations, null, new URLSearchParams(), 'stops', portsFor([0, 1, 2, 3, 4, 5, 5, 5], { title: '테마 견본 덱' })
	)).json();
	expect(specimen).toMatchObject({
		title: '테마 견본 덱',
		stops: 8,
		slideStops: [1, 1, 1, 1, 1, 3],
		dropped: []
	});

	const versioned = await (await comparisonResponse(
		generations, 'pages', new URLSearchParams({ at: '1'.repeat(40) }), 'stops',
		portsFor([0, 0, 1], { dropped: ['legacy'] })
	)).json();
	expect(versioned).toMatchObject({ stops: 3, slideStops: [2, 1], dropped: ['legacy'] });

	const empty = await (await comparisonResponse(
		generations, 'empty', new URLSearchParams(), 'stops', portsFor([])
	)).json();
	expect(empty).toMatchObject({ stops: 0, slideStops: [] });
});

it('0-기준 연속 구간 번호를 어긴 timeline.stops 는 잘못된 slideStops 를 만들지 않고 예외를 던진다', async () => {
	for (const bad of [[-1], [1.5], [1], [0, 2], [0, 1, 0]]) {
		await expect(comparisonResponse(generations, 'broken', new URLSearchParams(), 'stops', portsFor(bad))).rejects.toThrow();
	}
});

it('적용한 결과를 묻는 캡처만 덱 전체 글자 설정을 남기고, 나머지는 테마 이름 말고 덱을 바꾸지 않는다', () => {
	const opened = openedDeck('덱', [0], { font: 'sans' });
	const generation = generations.generation;
	if (!generation || !opened.ok) throw new Error('시험 자료가 비었다');
	expect(withCaptureTheme(generation, opened, ['default'], true)).toEqual({ ...opened, deck: { ...opened.deck, theme: 'default' } });
	expect(withCaptureTheme(generation, opened, ['default'])).toEqual(openedDeck('덱', [0]));
	expect(withCaptureTheme(generation, opened, ['없는-테마'], true)).toHaveProperty('issue');
});

it('적용한 결과는 내용 덱에만 1로 한 번 지정할 수 있다', async () => {
	const capture = async (id: string | null, query: string) =>
		(await comparisonResponse(generations, id, new URLSearchParams(query), 'capture', portsFor([0], { type: { font: 'sans' } }))).status;
	for (const query of ['applied=0', 'applied=', 'applied=1&applied=1']) expect(await capture('pages', 'theme=default&' + query)).toBe(400);
	expect(await capture(null, 'theme=default&applied=1')).toBe(400);
});

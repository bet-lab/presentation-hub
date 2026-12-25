import { describe, expect, it } from 'vitest';
import {
	CanvasOverflow,
	Drawn,
	Jumped,
	ObjectsMisnamed,
	PathMismatch,
	RenderFailed,
	Returned,
	Revisited,
	Rewound,
	RewindMismatch,
	ScreensDiffer,
	Shot,
	Walked,
	type Mismatch,
	type Route
} from './check.model.ts';
import { Canvas, Detail, InvalidValue, Progress, Screen } from './check.values.ts';
import { compareShots, findingsOf } from './compare.decide.ts';

// 그린 결과를 판정하는 순수 함수. 브라우저 없이 화소 배열로 본다.

const progressOf = (raw: number): Progress => {
	const progress = Progress.parse(raw);
	if (progress instanceof InvalidValue) throw new Error(`시험의 진행도가 틀렸다: ${raw}`);
	return progress;
};

/** 폭 2, 높이 1 의 화면. 화소마다 RGBA 넷이다 */
const screenOf = (...rgba: number[]): Screen => {
	const screen = Screen.parse(2, 1, Uint8Array.from(rgba));
	if (screen instanceof InvalidValue) throw new Error('시험의 화면이 틀렸다');
	return screen;
};

const WHITE = [255, 255, 255, 255];
const BLACK = [0, 0, 0, 255];
const NEARLY_WHITE = [255, 255, 254, 255];

const shot = (progress: number, route: Route, ...rgba: number[]): Shot => new Shot(progressOf(progress), route, screenOf(...rgba));

/** 견주기 쉬운 꼴: 규칙 이름, 진행도, 다른 화소 수 */
const rows = (found: readonly Mismatch[]): [string, number, number][] =>
	found.map((m) => {
		if (m instanceof RewindMismatch) return ['rewind-mismatch', m.shot.progress.value, m.differing.value];
		if (m instanceof PathMismatch) return ['path-mismatch', m.shot.progress.value, m.differing.value];
		const never: never = m;
		return never;
	});

describe('compareShots', () => {
	it('경로끼리는 화소가 하나라도 다르면 path-mismatch, 되감은 화면이 다르면 rewind-mismatch', () => {
		const found = compareShots([
			shot(0, new Walked(), ...WHITE, ...WHITE),
			shot(0.5, new Walked(), ...WHITE, ...BLACK),
			shot(1, new Walked(), ...BLACK, ...BLACK),
			// 되감아 온 화면: 0.5 는 처음과 같고 0 은 화소 둘이 다르다
			shot(0.5, new Rewound(), ...WHITE, ...BLACK),
			shot(0, new Rewound(), ...BLACK, ...BLACK),
			// 바로 건너뛴 화면: 채널 하나의 값 1 차이도 다른 화소다
			shot(1, new Jumped(), ...BLACK, ...[0, 0, 1, 255])
		]);
		expect(rows(found)).toEqual([
			['rewind-mismatch', 0, 2],
			['path-mismatch', 1, 1]
		]);
	});

	it('모든 길의 화면이 화소 하나까지 같으면 찾은 것이 없다', () => {
		const found = compareShots([
			shot(0, new Walked(), ...WHITE, ...NEARLY_WHITE),
			shot(1, new Walked(), ...BLACK, ...WHITE),
			shot(0, new Rewound(), ...WHITE, ...NEARLY_WHITE),
			shot(1, new Jumped(), ...BLACK, ...WHITE)
		]);
		expect(found).toEqual([]);
	});

	it('견줄 화면은 같은 진행도에 차례로 걸어서 닿은 화면이다. 진행도가 다른 화면과는 견주지 않는다', () => {
		const found = compareShots([
			shot(0, new Walked(), ...WHITE, ...WHITE),
			shot(1, new Walked(), ...BLACK, ...BLACK),
			shot(0, new Rewound(), ...WHITE, ...WHITE),
			shot(1, new Jumped(), ...BLACK, ...BLACK)
		]);
		expect(found).toEqual([]);
	});

	it('찾은 것은 견준 두 화면을 함께 가진다', () => {
		const walked = shot(0, new Walked(), ...WHITE, ...WHITE);
		const rewound = shot(0, new Rewound(), ...WHITE, ...BLACK);
		const [found] = compareShots([walked, rewound]);
		expect(found).toBeInstanceOf(RewindMismatch);
		expect(found?.reference).toBe(walked);
		expect(found?.shot).toBe(rewound);
	});

	it('같은 문서에서 끝을 다시 밟은 화면은 그 문서가 끝을 처음 밟은 화면과 견주어 rewind-mismatch', () => {
		const walkedEnd = shot(1, new Walked(), ...BLACK, ...BLACK);
		const jumped = shot(1, new Jumped(), ...BLACK, ...BLACK);
		const revisited = shot(1, new Revisited(), ...BLACK, ...WHITE);
		const found = compareShots([walkedEnd, jumped, revisited]);
		expect(rows(found)).toEqual([['rewind-mismatch', 1, 1]]);
		expect(found[0]?.reference).toBe(jumped);
		expect(found[0]?.shot).toBe(revisited);
	});

	it('끝에서 처음 돌아온 가운데 화면은 가운데를 본 뒤 끝에서 되감아 온 화면과 견주어 path-mismatch', () => {
		const walked = shot(0.5, new Walked(), ...WHITE, ...WHITE);
		const rewound = shot(0.5, new Rewound(), ...WHITE, ...WHITE);
		const returned = shot(0.5, new Returned(), ...BLACK, ...WHITE);
		const found = compareShots([walked, rewound, returned]);
		expect(rows(found)).toEqual([['path-mismatch', 0.5, 1]]);
		expect(found[0]?.reference).toBe(rewound);
		expect(found[0]?.shot).toBe(returned);
	});

	it('되감아 온 화면이 이미 어긋났으면, 끝에서 처음 돌아온 화면이 그와 같을 때 같은 어긋남을 다시 세지 않는다', () => {
		// 지나온 가장 큰 진행도를 붙드는 장면: 끝을 거친 뒤의 가운데는 어느 문서에서나 같고, 처음 닿은 가운데와만 다르다
		const found = compareShots([
			shot(0.5, new Walked(), ...WHITE, ...WHITE),
			shot(1, new Walked(), ...BLACK, ...BLACK),
			shot(0.5, new Rewound(), ...BLACK, ...WHITE),
			shot(1, new Jumped(), ...BLACK, ...BLACK),
			shot(1, new Revisited(), ...BLACK, ...BLACK),
			shot(0.5, new Returned(), ...BLACK, ...WHITE)
		]);
		expect(rows(found)).toEqual([['rewind-mismatch', 0.5, 1]]);
	});

	it('크기가 다른 두 화면은 큰 쪽의 화소가 모두 다른 것으로 센다', () => {
		const wide = Screen.parse(3, 1, Uint8Array.from([...WHITE, ...WHITE, ...WHITE]));
		if (wide instanceof InvalidValue) throw new Error('시험의 화면이 틀렸다');
		const found = compareShots([shot(1, new Walked(), ...WHITE, ...WHITE), new Shot(progressOf(1), new Jumped(), wide)]);
		expect(rows(found)).toEqual([['path-mismatch', 1, 3]]);
	});
});

describe('findingsOf', () => {
	const [canvas] = Canvas.ALL;
	if (canvas === undefined) throw new Error('캔버스가 있어야 한다');

	it('찍은 화면의 어긋남, 잰 넘침, 틀린 이름을 그 캔버스의 찾은 것으로 모은다', () => {
		const walked = shot(0, new Walked(), ...WHITE, ...WHITE);
		const rewound = shot(0, new Rewound(), ...WHITE, ...BLACK);
		const overflow = new CanvasOverflow(canvas, walked.progress, walked.screen, [Detail.of('p 가 캔버스 밖으로 나간다')]);
		const misnamed = new ObjectsMisnamed(canvas, walked.progress, [Detail.of('이름이 빈 물체가 있다')]);
		const found = findingsOf(new Drawn(canvas, [walked, rewound], [overflow], [misnamed]));
		expect(found).toHaveLength(3);
		const [differ, over, name] = found;
		expect(differ).toBeInstanceOf(ScreensDiffer);
		expect(differ instanceof ScreensDiffer ? differ.canvas : null).toBe(canvas);
		expect(differ instanceof ScreensDiffer ? differ.mismatch : null).toBeInstanceOf(RewindMismatch);
		expect(over).toBe(overflow);
		expect(name).toBe(misnamed);
	});

	it('어긋남도 넘침도 없으면 찾은 것이 없고, 그리지 못한 캔버스는 그 실패 하나다', () => {
		const same = [shot(0, new Walked(), ...WHITE, ...WHITE), shot(0, new Rewound(), ...WHITE, ...WHITE)];
		expect(findingsOf(new Drawn(canvas, same, []))).toEqual([]);
		const failed = new RenderFailed(canvas, Detail.of('ready-timeout'));
		expect(findingsOf(failed)).toEqual([failed]);
	});
});

describe('Screen', () => {
	it('화소 수와 바이트 수가 맞지 않으면 받지 않는다', () => {
		expect(Screen.parse(2, 1, Uint8Array.from(WHITE))).toBeInstanceOf(InvalidValue);
		expect(Screen.parse(0, 1, new Uint8Array(0))).toBeInstanceOf(InvalidValue);
		expect(Screen.parse(1.5, 1, Uint8Array.from(WHITE))).toBeInstanceOf(InvalidValue);
	});
});

describe('Progress', () => {
	it('0 이상 1 이하의 수만 받는다', () => {
		for (const bad of [-0.1, 1.1, Number.NaN]) expect(Progress.parse(bad), String(bad)).toBeInstanceOf(InvalidValue);
		expect(progressOf(0.5).value).toBe(0.5);
	});
});

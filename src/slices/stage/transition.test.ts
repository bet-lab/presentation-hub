import { describe, expect, it } from 'vitest';
import { Fraction, SegmentIndex } from './deck.values.ts';
import { InvalidValue, Mode, Phase, Progress } from './scene-input.values.ts';
import { PlanRejected } from './deck.model.ts';
import { readPlan } from './deck-plan.wire.ts';
import { readFrame } from './frame.wire.ts';
import { frameSegments, leavingInput, type Bend } from './segment.decide.ts';
import {
	ContinueEnter,
	CrossfadeEnter,
	CutEnter,
	EnteringLayer,
	FadeEnter,
	Hidden,
	MorphEnter,
	NoSource,
	OtherEnter,
	PushEnter,
	ZoomEnter,
	Visible,
	type Enter,
	type SegmentDraw,
	type TransitionLook
} from './segment.model.ts';
import { continueSource, transitionLook } from './transition.decide.ts';

// 전환의 모습(나가는 구간과 들어오는 구간의 불투명도와 쌓는 차례)은 전환의 종류와 t 만의 함수다. 그리고 이어 가기의 원본을 가리는 규칙.

const fraction = (raw: number): Fraction => {
	const parsed = Fraction.parse(raw);
	if (parsed instanceof InvalidValue) throw new Error('몫이 아니다');
	return parsed;
};
const index = (raw: number): SegmentIndex => {
	const parsed = SegmentIndex.parse(raw);
	if (parsed instanceof InvalidValue) throw new Error('구간 번호가 아니다');
	return parsed;
};
const SOURCE = index(0);

/**
 * 눈에 보이는 몫. 위에 쌓인 구간은 제 불투명도만큼, 아래 구간은 위 구간이 비치는 만큼만 보인다(구간의 무대는 불투명한 바탕을 가진다).
 * 둘의 합이 1 보다 작으면 나머지는 무대 뒤의 바탕이다
 */
const seen = (look: TransitionLook): { leaving: number; entering: number } => {
	const leaving = look.leaving.opacity.value;
	const entering = look.entering.opacity.value;
	return look.entering.order.value > look.leaving.order.value
		? { leaving: leaving * (1 - entering), entering }
		: { leaving, entering: entering * (1 - leaving) };
};
const lookAt = (enter: Enter, source: SegmentIndex | NoSource, t: number): TransitionLook => transitionLook(enter, source, fraction(t));
/** 견줄 수 있게 수로만 적은 모습 */
const plain = (look: TransitionLook) => ({
	leaving: { opacity: look.leaving.opacity.value, order: look.leaving.order.value },
	entering: { opacity: look.entering.opacity.value, order: look.entering.order.value }
});

const KINDS: Record<string, Enter> = {
	fade: new FadeEnter(),
	crossfade: new CrossfadeEnter(),
	continue: new ContinueEnter()
};
const kind = (name: string): Enter => {
	const enter = KINDS[name];
	if (enter === undefined) throw new Error(`시험의 결함: 모르는 종류 ${name}`);
	return enter;
};

describe('전환의 모습', () => {
	it('cut 은 t 와 무관하게 들어오는 구간만 보인다', () => {
		for (const t of [0, 0.25, 0.5, 1]) {
			expect(seen(lookAt(new CutEnter(), new NoSource(), t)), `t=${t}`).toEqual({ leaving: 0, entering: 1 });
		}
	});

	it.each(['fade', 'crossfade', 'continue'])('%s 는 t=0 에서 앞 화면, t=1 에서 뒤 화면이다', (name) => {
		expect(seen(lookAt(kind(name), SOURCE, 0))).toEqual({ leaving: 1, entering: 0 });
		expect(seen(lookAt(kind(name), SOURCE, 1))).toEqual({ leaving: 0, entering: 1 });
	});

	it('같은 t 로 다시 가면 같은 모습이다', () => {
		for (const enter of [new CutEnter(), new FadeEnter(), new CrossfadeEnter(), new ContinueEnter(), new OtherEnter()]) {
			// 앞으로 갔다가 되감아 같은 t 에 서도 같다. 모습은 지나온 길을 기억하지 않는다
			const first = plain(lookAt(enter, SOURCE, 0.3));
			lookAt(enter, SOURCE, 0.9);
			lookAt(enter, SOURCE, 0.1);
			expect(plain(lookAt(enter, SOURCE, 0.3))).toEqual(first);
		}
	});

	it.each([0, 0.25, 0.5, 0.75, 1])('밀기와 확대는 굽힌 몫 %s 에서 논리 폭과 중심을 기준으로 그린다', (t) => {
		const push = lookAt(new PushEnter(), SOURCE, t);
		expect(plain(push)).toEqual({ leaving: { opacity: 1, order: 1 }, entering: { opacity: 1, order: 2 } });
		expect(push.leaving.motion?.value).toBe(t);
		expect(push.entering.motion?.value).toBe(1 - t);
		const zoom = lookAt(new ZoomEnter(), SOURCE, t);
		expect(plain(zoom)).toEqual({ leaving: { opacity: 1, order: 1 }, entering: { opacity: t, order: 2 } });
		expect(zoom.entering.motion?.value).toBeCloseTo(0.9 + t / 10);
	});

	it('짝이 없는 continue, morph, wipe 는 crossfade 로 그린다', () => {
		for (const t of [0, 0.2, 0.5, 0.8, 1]) {
			const crossfade = plain(lookAt(new CrossfadeEnter(), new NoSource(), t));
			// 짝이 없는 이어 가기
			expect(plain(lookAt(new ContinueEnter(), new NoSource(), t)), `continue t=${t}`).toEqual(crossfade);
			// 모핑은 두 배경을 교차시키고 앵커가 있으면 그 위에서 따로 움직인다.
			expect(plain(lookAt(new MorphEnter([]), SOURCE, t)), `morph t=${t}`).toEqual(crossfade);
			expect(plain(lookAt(new OtherEnter(), SOURCE, t)), `그 밖 t=${t}`).toEqual(crossfade);
		}
	});

	it('fade 는 앞 화면이 다 사라진 뒤에 뒤 화면이 나타난다', () => {
		// 앞 절반: 앞 화면만 옅어지고 뒤 화면은 아직 없다
		expect(seen(lookAt(new FadeEnter(), new NoSource(), 0.25))).toEqual({ leaving: 0.5, entering: 0 });
		// 가운데: 둘 다 없다(무대 뒤의 바탕만 보인다)
		expect(seen(lookAt(new FadeEnter(), new NoSource(), 0.5))).toEqual({ leaving: 0, entering: 0 });
		// 뒤 절반: 뒤 화면만 짙어진다
		expect(seen(lookAt(new FadeEnter(), new NoSource(), 0.75))).toEqual({ leaving: 0, entering: 0.5 });
	});

	it('crossfade 는 두 화면을 겹쳐 바꾼다: 어느 t 에서나 두 화면의 몫을 더하면 1 이다', () => {
		for (const t of [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1]) {
			const { leaving, entering } = seen(lookAt(new CrossfadeEnter(), new NoSource(), t));
			expect(entering, `t=${t}`).toBeCloseTo(t, 10);
			expect(leaving + entering, `t=${t}`).toBeCloseTo(1, 10);
		}
		// 들어오는 구간이 위에서 짙어지고, 나가는 구간은 그 아래에 다 보이는 채로 있다
		const look = lookAt(new CrossfadeEnter(), new NoSource(), 0.4);
		expect(look.entering.order.value).toBeGreaterThan(look.leaving.order.value);
		expect(look.leaving.opacity.value).toBe(1);
	});

	it('짝이 맞는 continue 는 다 보이는 뒤 화면(원본 장면) 위에서 앞 화면이 물러난다', () => {
		for (const t of [0, 0.25, 0.5, 0.75, 1]) {
			const look = lookAt(new ContinueEnter(), SOURCE, t);
			// 들어오는 구간은 처음부터 아래에 다 보이게 놓이고, 나가는 구간이 그 위에서 옅어진다
			expect(look.entering.opacity.value, `t=${t}`).toBe(1);
			expect(look.leaving.order.value, `t=${t}`).toBeGreaterThan(look.entering.order.value);
			expect(look.leaving.opacity.value, `t=${t}`).toBeCloseTo(1 - t, 10);
		}
	});
});

// ---------- 편 덱에서 읽기 ----------

const segmentJson = (o: { scene: string; seed: number; kind: string; continueFrom: number | null }) => ({
	scene: o.scene,
	seed: o.seed,
	props: {},
	enter: { kind: o.kind, ease: 'ease-out' },
	morphCandidates: [],
	continueFrom: o.continueFrom
});
const planOf = (segments: ReturnType<typeof segmentJson>[]) => {
	const plan = readPlan({
		canvas: { w: 1280, h: 720 },
		theme: 'default',
		segments,
		stops: segments.map((_segment, i) => ({ segment: i, progress: 0, at: 0, pageFrame: null }))
	});
	if (plan instanceof PlanRejected) throw new Error(plan.detail.text);
	return plan;
};
const segmentAt = (plan: ReturnType<typeof planOf>, at: number) => {
	const segment = plan.segments[at];
	if (segment === undefined) throw new Error(`시험의 결함: 구간 ${at} 이 없다`);
	return segment;
};

describe('편 덱의 전환 읽기', () => {
	it('전환의 종류마다 제 값으로 읽고, 모르는 종류(wipe)는 그 밖으로 읽는다', () => {
		const names = ['cut', 'fade', 'crossfade', 'continue', 'morph', 'push', 'zoom', 'wipe'];
		const plan = planOf(names.map((name) => segmentJson({ scene: 'a', seed: 1, kind: name, continueFrom: null })));
		const read = plan.segments.map((segment) => segment.entrance.enter.constructor);
		expect(read).toEqual([CutEnter, FadeEnter, CrossfadeEnter, ContinueEnter, MorphEnter, PushEnter, ZoomEnter, OtherEnter]);
		expect(segmentAt(plan, 1).entrance.ease.text).toBe('ease-out');
	});

	it('continueFrom 이 제 번호보다 앞의 구간이 아니면 편 덱을 거절한다', () => {
		const withSource = (continueFrom: number) =>
			readPlan({
				canvas: { w: 1280, h: 720 },
				theme: 'default',
				segments: [
					segmentJson({ scene: 'a', seed: 1, kind: 'cut', continueFrom: null }),
					segmentJson({ scene: 'a', seed: 1, kind: 'continue', continueFrom })
				],
				stops: []
			});
		expect(withSource(0)).not.toBeInstanceOf(PlanRejected);
		for (const wrong of [1, 2, -1, 0.5]) {
			const result = withSource(wrong);
			expect(result, `continueFrom ${wrong}`).toBeInstanceOf(PlanRejected);
			if (result instanceof PlanRejected) expect(result.detail.text).toContain('segments.1.continueFrom');
		}
	});
});

describe('이어 가기의 원본', () => {
	it('덱을 편 쪽이 짝지은 원본과 씨앗이 같으면 그 구간이 원본이다', () => {
		const plan = planOf([
			segmentJson({ scene: 'board', seed: 7, kind: 'cut', continueFrom: null }),
			segmentJson({ scene: 'slide', seed: 2, kind: 'cut', continueFrom: null }),
			segmentJson({ scene: 'board', seed: 7, kind: 'continue', continueFrom: 0 })
		]);
		const source = continueSource(plan, segmentAt(plan, 2));
		expect(source).toBeInstanceOf(SegmentIndex);
		if (source instanceof SegmentIndex) expect(source.value).toBe(0);
	});

	it('원본과 씨앗이 다르면 짝이 맞지 않는 것으로 본다(앞부분의 마지막 화면이 그대로 나오지 않는다)', () => {
		const plan = planOf([
			segmentJson({ scene: 'board', seed: 7, kind: 'cut', continueFrom: null }),
			segmentJson({ scene: 'slide', seed: 2, kind: 'cut', continueFrom: null }),
			segmentJson({ scene: 'board', seed: 8, kind: 'continue', continueFrom: 0 })
		]);
		expect(continueSource(plan, segmentAt(plan, 2))).toBeInstanceOf(NoSource);
	});

	it('덱을 편 쪽이 짝을 짓지 않았으면 원본이 없다', () => {
		const plan = planOf([
			segmentJson({ scene: 'board', seed: 7, kind: 'cut', continueFrom: null }),
			segmentJson({ scene: 'board', seed: 7, kind: 'continue', continueFrom: null })
		]);
		expect(continueSource(plan, segmentAt(plan, 1))).toBeInstanceOf(NoSource);
	});
});

// ---------- 나가는 구간의 입력 ----------

describe('나가는 구간의 입력', () => {
	// 구간 0 의 끝 자리는 진행도 0.5, 기준 시각 2초다. 구간 1 로 교차로 넘어간다
	const read = readPlan({
		canvas: { w: 1280, h: 720 },
		theme: 'default',
		segments: [
			segmentJson({ scene: 'board', seed: 7, kind: 'cut', continueFrom: null }),
			segmentJson({ scene: 'slide', seed: 2, kind: 'crossfade', continueFrom: null })
		],
		stops: [
			{ segment: 0, progress: 0.5, at: 2, pageFrame: null },
			{ segment: 1, progress: 0, at: 5, pageFrame: null }
		]
	});
	if (read instanceof PlanRejected) throw new Error(read.detail.text);
	const plan = read;
	const inputOf = (draws: readonly SegmentDraw[], at: number) => {
		const draw = draws.find((d) => d.segment.index.value === at);
		if (draw === undefined) throw new Error(`시험의 결함: 구간 ${at} 을 띄우지 않는다`);
		return draw.input;
	};
	/** 구간 0 이 지금 구간일 때 그린 입력 */
	const drawnAt = (progress: number, time: number) =>
		inputOf(frameSegments(plan, frameOf({ stop: 0, t: 1, time, transition: null }), progressOf(progress), straight, Mode.edit()), 0);
	/** 구간 1 로 넘어가는 전환의 프레임에서 구간 0 에 줄 입력(끝 자리의 기준 화면) */
	const planned = () =>
		inputOf(frameSegments(plan, frameOf({ stop: 1, t: 0, time: 5, transition: { from: 0, t: 0 } }), progressOf(0), straight, Mode.edit()), 0);

	it('전환의 프레임이 정한 것은 끝 자리의 기준 화면이다', () => {
		const input = planned();
		expect([input.progress.value, input.time.seconds, input.phase.is(Phase.leaving())]).toEqual([0.5, 2, true]);
	});

	it('머물며 기준 시각보다 뒤까지 그린 구간은 그리던 시각에 둔다(시각을 되감지 않는다)', () => {
		const input = leavingInput(drawnAt(0.5, 3.5), planned());
		expect([input.progress.value, input.time.seconds, input.phase.is(Phase.leaving())]).toEqual([0.5, 3.5, true]);
	});

	it('끝 자리에 닿기 전까지만 그린 구간은 끝 자리의 기준 화면으로 그린다(그 이동을 끝낸 화면)', () => {
		const input = leavingInput(drawnAt(0.3, 1.2), planned());
		expect([input.progress.value, input.time.seconds, input.phase.is(Phase.leaving())]).toEqual([0.5, 2, true]);
		// 기준 시각에 서 있던 구간도 그대로다
		expect(leavingInput(drawnAt(0.5, 2), planned()).time.seconds).toBe(2);
	});
});

// ---------- 프레임의 구간마다의 모습 ----------

const frameOf = (json: Parameters<typeof readFrame>[0]) => {
	const frame = readFrame(json);
	if (frame instanceof InvalidValue) throw new Error('프레임이 아니다');
	return frame;
};
const progressOf = (raw: number): Progress => {
	const progress = Progress.parse(raw);
	if (progress instanceof InvalidValue) throw new Error('진행도가 아니다');
	return progress;
};
/** 구간마다의 모습을 견줄 수 있게 적는다: 숨김, 다 보임, 겹쳐 놓은 들어오는·나가는 구간(불투명도와 쌓는 차례) */
const shownAs = (draw: SegmentDraw): unknown => {
	const v = draw.visibility;
	if (v instanceof Hidden) return 'hidden';
	if (v instanceof Visible) return 'visible';
	return { layer: v instanceof EnteringLayer ? 'entering' : 'leaving', opacity: v.opacity.value, order: v.order.value };
};
const looksOf = (draws: readonly SegmentDraw[]): unknown[] => draws.map((draw) => [draw.segment.index.value, shownAs(draw)]);
/** 이징을 거치지 않는 굽힘 */
const straight: Bend = (_ease, t) => t;

describe('프레임의 구간마다의 모습', () => {
	it('후보가 없는 모핑은 일반 교차처럼 재생 프레임의 시각과 진행도를 쓴다', () => {
		const plan = planOf(['cut', 'morph'].map((kind) => segmentJson({ scene: 'board', seed: 3, kind, continueFrom: null })));
		const frame = frameOf({ stop: 1, t: 0.5, time: 0.5, transition: { from: 0, t: 0.5 } });
		const draws = frameSegments(plan, frame, progressOf(0.25), straight, Mode.present());
		expect(draws.map(({ input }) => [input.progress.value, input.time.seconds])).toEqual([[0, 0], [0.25, 0.5]]);
	});

	it('후보가 있는 모핑 중 임의의 재생 시각과 진행도에서도 두 구간의 기준 입력과 쪽 틀이 일정하다', () => {
		const plan = readPlan({
			canvas: { w: 1280, h: 720 }, theme: 'default',
			segments: [
				segmentJson({ scene: 'board', seed: 3, kind: 'cut', continueFrom: null }),
				{ ...segmentJson({ scene: 'board', seed: 3, kind: 'morph', continueFrom: null }), morphCandidates: ['heading'] }
			],
			stops: [
				{ segment: 0, progress: 0, at: 0, pageFrame: null },
				{ segment: 0, progress: 0.6, at: 1, pageFrame: { page: 2, source: '앞' } },
				{ segment: 1, progress: 0.2, at: 3, pageFrame: { page: 3, source: '뒤' } },
				{ segment: 1, progress: 0.9, at: 4, pageFrame: null }
			]
		});
		if (plan instanceof PlanRejected) throw new Error(plan.detail.text);
		let seed = 345;
		for (let i = 0; i < 64; i += 1) {
			seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
			const t = seed / 2 ** 32;
			const frame = frameOf({ stop: 2, t, time: 3 + t, transition: { from: 0, t } });
			const draws = frameSegments(plan, frame, progressOf(t), straight, Mode.present());
			expect(draws.map(({ input }) => [input.progress.value, input.time.seconds])).toEqual([[0.6, 1], [0.2, 3]]);
			expect(draws.map(({ pageFrame }) => pageFrame)).toEqual(plan.stops.slice(1, 3).map((stop) => stop.pageFrame));
		}
	});

	// 구간 넷. 구간 2 는 구간 0 을 원본으로 이어 가고(씨앗이 같다), 구간 3 은 교차로 들어온다
	const plan = planOf([
		segmentJson({ scene: 'board', seed: 7, kind: 'cut', continueFrom: null }),
		segmentJson({ scene: 'slide', seed: 2, kind: 'fade', continueFrom: null }),
		segmentJson({ scene: 'board', seed: 7, kind: 'continue', continueFrom: 0 }),
		segmentJson({ scene: 'end', seed: 4, kind: 'crossfade', continueFrom: null })
	]);

	it('전환이 없으면 지금 구간만 다 보이고 미리 띄운 구간은 숨긴다', () => {
		const draws = frameSegments(plan, frameOf({ stop: 1, t: 1, time: 0, transition: null }), progressOf(0), straight, Mode.edit());
		expect(looksOf(draws)).toEqual([
			[0, 'hidden'],
			[1, 'visible'],
			[2, 'hidden']
		]);
	});

	it('전환 중에는 들어오는 구간의 전환으로 나가는 구간과 들어오는 구간을 겹쳐 놓고, 미리 띄운 구간은 숨긴다', () => {
		// 구간 2 에서 구간 3 으로(교차): 나가는 구간은 아래에 다 보이고, 들어오는 구간이 위에서 t 만큼 보인다
		const crossing = frameSegments(plan, frameOf({ stop: 3, t: 0.25, time: 0, transition: { from: 2, t: 0.25 } }), progressOf(0), straight, Mode.edit());
		expect(looksOf(crossing)).toEqual([
			[2, { layer: 'leaving', opacity: 1, order: 1 }],
			[3, { layer: 'entering', opacity: 0.25, order: 2 }]
		]);
		// 구간 0 에서 구간 1 로(페이드): 앞 절반에는 나가는 구간만 옅어진다. 뒤의 구간 2 는 미리 띄운 채 숨긴다
		const fading = frameSegments(plan, frameOf({ stop: 1, t: 0.25, time: 0, transition: { from: 0, t: 0.25 } }), progressOf(0), straight, Mode.edit());
		expect(looksOf(fading)).toEqual([
			[0, { layer: 'leaving', opacity: 0.5, order: 2 }],
			[1, { layer: 'entering', opacity: 0, order: 1 }],
			[2, 'hidden']
		]);
	});

	it('전환의 t 는 들어오는 구간의 이징 이름으로 굽힌 값을 쓴다', () => {
		const calls: { ease: string; t: number }[] = [];
		const bend: Bend = (ease, t) => {
			calls.push({ ease: ease.text, t: t.value });
			return fraction(0.5);
		};
		const draws = frameSegments(plan, frameOf({ stop: 3, t: 0.1, time: 0, transition: { from: 2, t: 0.1 } }), progressOf(0), bend, Mode.edit());
		expect(calls).toEqual([{ ease: 'ease-out', t: 0.1 }]);
		expect(looksOf(draws)).toEqual([
			[2, { layer: 'leaving', opacity: 1, order: 1 }],
			[3, { layer: 'entering', opacity: 0.5, order: 2 }]
		]);
		// 전환이 없는 프레임은 굽히지 않는다
		frameSegments(plan, frameOf({ stop: 3, t: 1, time: 0, transition: null }), progressOf(0), bend, Mode.edit());
		expect(calls).toHaveLength(1);
	});

	it('짝이 맞는 이어 가기는 들어오는 구간을 아래에 다 보이게 놓고 나가는 구간을 그 위에서 옅게 한다', () => {
		const draws = frameSegments(plan, frameOf({ stop: 2, t: 0.25, time: 0, transition: { from: 1, t: 0.25 } }), progressOf(0), straight, Mode.edit());
		expect(looksOf(draws)).toEqual([
			[1, { layer: 'leaving', opacity: 0.75, order: 2 }],
			[2, { layer: 'entering', opacity: 1, order: 1 }],
			[3, 'hidden']
		]);
	});

	it('원본과 씨앗이 다른 이어 가기는 교차로 놓는다', () => {
		const mismatched = planOf([
			segmentJson({ scene: 'board', seed: 7, kind: 'cut', continueFrom: null }),
			segmentJson({ scene: 'slide', seed: 2, kind: 'cut', continueFrom: null }),
			segmentJson({ scene: 'board', seed: 8, kind: 'continue', continueFrom: 0 })
		]);
		const draws = frameSegments(mismatched, frameOf({ stop: 2, t: 0.25, time: 0, transition: { from: 1, t: 0.25 } }), progressOf(0), straight, Mode.edit());
		expect(looksOf(draws)).toEqual([
			[1, { layer: 'leaving', opacity: 1, order: 1 }],
			[2, { layer: 'entering', opacity: 0.25, order: 2 }]
		]);
	});
});

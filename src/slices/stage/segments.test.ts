import { afterEach, describe, expect, it } from 'vitest';
import { FontTimeout } from './deck.values.ts';
import { InvalidValue, Phase, Progress } from './scene-input.values.ts';
import { PlanRejected } from './deck.model.ts';
import { readPlan } from './deck-plan.wire.ts';
import { readFrame } from './frame.wire.ts';
import { createPlayer, type PlayerMessageEvent, type PlayerWindow } from './player.client.ts';
import type { MoveProgress, TimelineJson } from './ports.ts';
import { frameSegments, visibility } from './segment.decide.ts';
import { Hidden, Visible } from './segment.model.ts';

// 무대가 한 프레임에서 띄우는 구간 셋(지금 구간과 그 앞뒤), 구간마다의 phase 와 보일지, 진행도 포트, 없는 장면의 상자.
// 창·효과 묶음·덱 펴기·진행도 포트·장면 청크는 가짜다. 실제 시간을 기다리지 않는다.

const ORIGIN = 'http://hub.test';
const BASE = `${ORIGIN}/g/0123456789abcdef/player.html`;
const GEN = '/g/0123456789abcdef';
const abs = (path: string): string => `${ORIGIN}${path}`;

const segment = (index: number, scene: string): TimelineJson['segments'][number] => ({
	id: `s${index}`,
	scene,
	sceneFound: true,
	sceneVersion: 1,
	seed: index + 1,
	props: { title: `구간${index}` },
	range: [0, 1],
	enter: { kind: 'cut', dur: 0, ease: 'ease-in-out', params: null },
	continueFrom: null,
	warnings: []
});
const stop = (seg: number, progress: number, at: number): TimelineJson['stops'][number] => ({
	segment: seg,
	progress,
	at,
	dur: 0,
	ease: 'ease-in-out',
	autoAfter: null
});

/** 구간 넷(장면 a·b·c·d). 구간 1 에는 정지 자리가 둘이다 */
const FOUR: TimelineJson = {
	canvas: { w: 1280, h: 800 },
	theme: 'default',
	segments: [segment(0, 'a'), segment(1, 'b'), segment(2, 'c'), segment(3, 'd')],
	stops: [stop(0, 0, 0), stop(1, 0.25, 1), stop(1, 0.75, 1.5), stop(2, 0, 2), stop(3, 1, 3)]
};

const SCENES = Object.fromEntries(['a', 'b', 'c', 'd'].map((id) => [id, { js: `${GEN}/scenes/${id}.js`, css: [] }]));

const deckMessage = (seq: number, at: number, scenes: Record<string, unknown> = SCENES) => ({
	type: 'deck',
	seq,
	deck: { v: 1, id: 'segments' },
	sceneMetas: { scenes: [] },
	scenes,
	themes: { default: { css: `${GEN}/themes/default/theme-22222222.css`, fonts: [] } },
	at
});
const key = (code: string) => ({ type: 'key', code, shiftKey: false });

// ---------- 가짜 ----------

type Input = { progress: number; time: number; props: Readonly<Record<string, unknown>>; phase: string; seed: number };
type Log = { mounts: { label: string; input: Input }[]; updates: { label: string; input: Input }[]; destroys: string[] };

/** props.title 을 <p> 로 그리고 mount·update·destroy 를 적는다 */
const fakeScene = (label: string, log: Log) => ({
	scene: { id: label },
	configureMedia: () => {},
	mount: (target: HTMLElement, input: Input) => {
		log.mounts.push({ label, input });
		const p = target.ownerDocument.createElement('p');
		p.textContent = `${label}:${String(input.props.title)}`;
		target.append(p);
		return {
			update: (next: Input) => {
				log.updates.push({ label, input: next });
			},
			destroy: () => {
				log.destroys.push(label);
				p.remove();
			}
		};
	}
});

const flush = async (): Promise<void> => {
	for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};

const fontTimeout = (): FontTimeout => {
	const parsed = FontTimeout.parse(15_000);
	if (parsed instanceof InvalidValue) throw new Error('한도가 아니다');
	return parsed;
};

type Harness = Log & {
	root: HTMLElement;
	replies: unknown[];
	send(data: unknown): void;
	progressCalls: { timeline: TimelineJson; to: number; t: number }[];
};

let cleanup: Array<() => void> = [];
afterEach(() => {
	for (const f of cleanup) f();
	cleanup = [];
	document.head.replaceChildren();
	document.body.replaceChildren();
});

function start(o: { timeline?: TimelineJson; moveProgress?: MoveProgress } = {}): Harness {
	const listeners = new Set<(event: PlayerMessageEvent) => void>();
	const replies: unknown[] = [];
	const parent = { postMessage: (message: unknown) => replies.push(message) };
	const win: PlayerWindow = {
		parent,
		location: { href: BASE, origin: ORIGIN },
		innerWidth: 1280,
		innerHeight: 800,
		addEventListener: (type: 'message' | 'resize', listener: (event: PlayerMessageEvent) => void) => {
			if (type === 'message') listeners.add(listener);
		},
		removeEventListener: (type: 'message' | 'resize', listener: (event: PlayerMessageEvent) => void) => {
			if (type === 'message') listeners.delete(listener);
		}
	};
	const root = document.createElement('div');
	document.body.append(root);
	const log: Log = { mounts: [], updates: [], destroys: [] };
	const chunks = Object.fromEntries(['a', 'b', 'c', 'd'].map((id) => [abs(`${GEN}/scenes/${id}.js`), fakeScene(id, log)]));
	const progressCalls: Harness['progressCalls'] = [];
	const timeline = o.timeline ?? FOUR;
	const player = createPlayer({
		root,
		win,
		resolver: (ref) => ref,
		importChunk: (url) => {
			const chunk = chunks[url];
			return chunk === undefined ? Promise.reject(new Error(`없는 청크: ${url}`)) : Promise.resolve(chunk);
		},
		styleLoaded: async () => {},
		fontLoaded: async () => {},
		dropFonts: () => {},
		effects: {
			now: () => 0,
			after: () => () => {},
			frame: (done) => {
				let live = true;
				void Promise.resolve().then(() => {
					if (live) done();
				});
				return () => {
					live = false;
				};
			},
			hidden: () => false,
			onVisibilityChange: () => () => {},
			fontsReady: () => Promise.resolve()
		},
		fontTimeout: fontTimeout(),
		motions: () => ({ list: () => [], isKeyframes: () => false, isTransition: () => false }),
		expandDeck: () => timeline,
		moveProgress: (given, to, t) => {
			progressCalls.push({ timeline: given, to, t });
			if (o.moveProgress !== undefined) return o.moveProgress(given, to, t);
			const at = given.stops[to];
			if (at === undefined) throw new RangeError(`정지 자리 번호가 덱 밖이다: ${to}`);
			return at.progress;
		},
		ease: (_name, t) => t
	});
	cleanup.push(player.close);
	return {
		root,
		replies,
		send: (data) => {
			for (const listener of listeners) listener({ data, origin: ORIGIN, source: parent });
		},
		progressCalls,
		...log
	};
}

/** 무대 뿌리 아래 구간마다의 무대. 보이는지와 그 안의 글을 덱 차례가 아니라 놓인 차례로 적는다 */
const stages = (root: HTMLElement): { text: string; hidden: boolean }[] =>
	[...root.querySelectorAll<HTMLElement>(':scope > .ph-stage')].map((stage) => ({
		text: stage.textContent ?? '',
		hidden: stage.hasAttribute('inert') && stage.style.opacity === '0'
	}));
const visibleText = (root: HTMLElement): string[] => stages(root).filter((s) => !s.hidden).map((s) => s.text);

const planOf = (timeline: TimelineJson) => {
	const plan = readPlan(timeline);
	if (plan instanceof PlanRejected) throw new Error(plan.detail.text);
	return plan;
};
const progressOf = (raw: number): Progress => {
	const progress = Progress.parse(raw);
	if (progress instanceof InvalidValue) throw new Error('진행도가 아니다');
	return progress;
};
const frameOf = (json: Parameters<typeof readFrame>[0]) => {
	const frame = readFrame(json);
	if (frame instanceof InvalidValue) throw new Error('프레임이 아니다');
	return frame;
};
const PHASES: [string, Phase][] = [
	['entering', Phase.entering()],
	['active', Phase.active()],
	['leaving', Phase.leaving()],
	['idle', Phase.idle()]
];
const phaseName = (phase: Phase): string => PHASES.find(([, p]) => phase.is(p))?.[0] ?? '모름';

/** 값과 그 안의 객체·배열을 모두 얼린다. 얼린 값을 고치면 던진다(모듈은 엄격 모드다) */
const deepFreeze = <T>(value: T): T => {
	if (typeof value === 'object' && value !== null) {
		for (const inner of Object.values(value)) deepFreeze(inner);
		Object.freeze(value);
	}
	return value;
};

// ---------- 시험 ----------

describe('구간 셋', () => {
	it('지금 구간이 바뀌면 앞·지금·다음만 남기고 나머지를 destroy 한다', async () => {
		const h = start();
		// 정지 자리 3 은 구간 2(c). 앞 구간 1(b)·다음 구간 3(d)을 함께 띄우고, 구간 0(a)은 띄우지 않는다
		h.send(deckMessage(1, 3));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 3 }]);
		expect(h.mounts.map((m) => m.label)).toEqual(['b', 'c', 'd']);
		expect(stages(h.root)).toHaveLength(3);
		expect(visibleText(h.root)).toEqual(['c:구간2']);
		// 처음(구간 0)으로 가면 셋은 a·b 다. c·d 는 destroy 하고, b 는 남아 다시 올리지 않는다
		h.send(key('Home'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 0 });
		expect(h.destroys).toEqual(['c', 'd']);
		expect(h.mounts.map((m) => m.label)).toEqual(['b', 'c', 'd', 'a']);
		expect(stages(h.root)).toHaveLength(2);
		expect(visibleText(h.root)).toEqual(['a:구간0']);
	});

	it('앞 구간은 마지막 정지 자리의, 다음 구간은 첫 정지 자리의 기준 화면으로 띄운다', async () => {
		const h = start();
		h.send(deckMessage(1, 0));
		await flush();
		// 구간 1(b)의 첫 정지 자리: 진행도 0.25, 기준 시각 1초
		expect(h.mounts.find((m) => m.label === 'b')?.input).toMatchObject({ progress: 0.25, time: 1, phase: 'idle', seed: 2 });
		h.send(deckMessage(2, 3));
		await flush();
		// 구간 1(b)의 마지막 정지 자리: 진행도 0.75, 기준 시각 1.5초
		expect(h.mounts.filter((m) => m.label === 'b').at(-1)?.input).toMatchObject({ progress: 0.75, time: 1.5, phase: 'idle' });
	});

	it('같은 구간 안에서 옮기면 앞뒤 구간은 입력이 같아 다시 그리지 않고, 지금 구간만 update 한다', async () => {
		const h = start();
		h.send(deckMessage(1, 1));
		await flush();
		expect(h.mounts.map((m) => m.label)).toEqual(['a', 'b', 'c']);
		h.send(key('ArrowRight'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 2 });
		expect(h.mounts).toHaveLength(3);
		expect(h.updates.map((u) => [u.label, u.input.progress, u.input.phase])).toEqual([['b', 0.75, 'active']]);
		expect(h.destroys).toEqual([]);
	});

	it('phase 는 들어오는 구간 entering, 지금 active, 나가는 구간 leaving, 미리 띄운 구간 idle 이다', () => {
		const plan = planOf(FOUR);
		const progress = progressOf(0.5);
		// 전환이 없으면 지금 구간(정지 자리 3 의 구간 2)은 active, 앞뒤는 idle
		const still = frameSegments(plan, frameOf({ stop: 3, t: 1, time: 2, transition: null }), progress);
		expect(still.map((d) => [d.segment.index.value, phaseName(d.input.phase)])).toEqual([
			[1, 'idle'],
			[2, 'active'],
			[3, 'idle']
		]);
		// 구간 0 에서 구간 2 로 오는 전환: 나가는 구간 0 은 leaving, 들어오는 구간 2 는 entering, 앞뒤는 idle
		const moving = frameSegments(plan, frameOf({ stop: 3, t: 0.5, time: 2, transition: { from: 0, t: 0.5 } }), progress);
		expect(moving.map((d) => [d.segment.index.value, phaseName(d.input.phase)])).toEqual([
			[0, 'leaving'],
			[1, 'idle'],
			[2, 'entering'],
			[3, 'idle']
		]);
		// 지금 구간은 받은 진행도와 프레임의 시각을 쓴다
		expect(moving.find((d) => d.segment.index.value === 2)?.input.progress.value).toBe(0.5);
	});

	it('전환 중에는 들어오는 구간을 보이고 나가는 구간을 숨긴다(미리 띄운 구간도 숨기고, 전환이 없으면 지금 구간을 보인다)', () => {
		expect(visibility(Phase.entering())).toBeInstanceOf(Visible);
		expect(visibility(Phase.leaving())).toBeInstanceOf(Hidden);
		expect(visibility(Phase.idle())).toBeInstanceOf(Hidden);
		expect(visibility(Phase.active())).toBeInstanceOf(Visible);
	});
});

describe('진행도 포트', () => {
	it('FrameJson 의 stop·t 로 MoveProgress 포트를 불러 진행도를 얻는다', async () => {
		const h = start({ moveProgress: () => 0.375 });
		h.send(deckMessage(1, 2));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 2 }]);
		// 정지 자리의 기준 화면은 그 자리에 닿은 프레임(t = 1)이다. 펴는 함수가 돌려준 덱을 그대로 넘긴다
		expect(h.progressCalls).toHaveLength(1);
		expect(h.progressCalls[0]?.timeline).toBe(FOUR);
		expect(h.progressCalls[0]).toMatchObject({ to: 2, t: 1 });
		// 지금 구간(b)은 포트의 진행도, 앞뒤 구간은 편 덱의 기준 화면이다
		expect(h.mounts.map((m) => [m.label, m.input.progress])).toEqual([
			['a', 0],
			['b', 0.375],
			['c', 0]
		]);
	});

	it('포트가 0–1 밖의 진행도를 돌려주면 그리지 않고 stop-failed 로 답한다', async () => {
		const h = start({ moveProgress: () => 1.5 });
		h.send(deckMessage(1, 2));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop-failed', seq: 1, at: 2, message: expect.stringContaining('1.5') }]);
		expect(h.mounts).toEqual([]);
	});

	it('정지 자리가 없는 덱은 진행도 포트를 부르지 않고 deck-rejected 로 답한다', async () => {
		const h = start({ timeline: { ...FOUR, stops: [] } });
		h.send(deckMessage(1, 0));
		await flush();
		expect(h.replies).toEqual([{ type: 'deck-rejected', seq: 1, message: expect.stringContaining('없다') }]);
		expect(h.progressCalls).toEqual([]);
		expect(h.mounts).toEqual([]);
	});
});

describe('없는 장면', () => {
	it('없는 장면의 구간은 장면 id 를 적은 상자로 그린다', async () => {
		const h = start();
		const withoutB = Object.fromEntries(Object.entries(SCENES).filter(([id]) => id !== 'b'));
		h.send(deckMessage(1, 1, withoutB));
		await flush();
		// 그 정지 자리는 상자를 그린 채 stop 으로 답한다. 앞뒤 구간(a·c)은 장면으로 띄운다
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		expect(h.mounts.map((m) => m.label)).toEqual(['a', 'c']);
		expect(visibleText(h.root)).toEqual(['장면 b 가 없습니다']);
		const box = h.root.querySelector('.ph-stage > .ph-theme > [data-missing-scene="b"]');
		expect(box?.textContent).toBe('장면 b 가 없습니다');
		// 다른 구간으로 가면 상자는 앞 구간으로 숨고, 둘 넘게 떨어지면 뗀다
		h.send(key('End'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 4 });
		expect(h.root.querySelector('[data-missing-scene]')).toBeNull();
	});
});

describe('엔진은 받은 값을 고치지 않는다', () => {
	it('펴 놓은 덱의 props 를 고치지 않는다(얼린 덱으로 그리고 옮겨도 그대로다)', async () => {
		const snapshot = structuredClone(FOUR);
		const frozen = deepFreeze(structuredClone(FOUR));
		const h = start({ timeline: frozen });
		h.send(deckMessage(1, 1));
		await flush();
		h.send(key('ArrowRight'));
		await flush();
		h.send(key('End'));
		await flush();
		expect(h.replies).toEqual([
			{ type: 'stop', seq: 1, at: 1 },
			{ type: 'stop', seq: 1, at: 2 },
			{ type: 'stop', seq: 1, at: 4 }
		]);
		expect(frozen).toEqual(snapshot);
		// 장면에 넘긴 props 는 그 구간의 props 와 같은 값이다
		expect(h.mounts.find((m) => m.label === 'b')?.input.props).toEqual({ title: '구간1' });
	});
});

describe('구간이 적은 덱', () => {
	it('구간이 하나인 덱은 그 구간만 띄우고, 그 안에서 옮기면 update 한다', async () => {
		const one: TimelineJson = { ...FOUR, segments: [segment(0, 'a')], stops: [stop(0, 0, 0), stop(0, 0.5, 0.5)] };
		const h = start({ timeline: one });
		h.send(deckMessage(1, 1));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		expect(h.mounts.map((m) => m.label)).toEqual(['a']);
		expect(stages(h.root)).toEqual([{ text: 'a:구간0', hidden: false }]);
		h.send(key('ArrowLeft'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 0 });
		expect(h.updates.map((u) => [u.label, u.input.progress])).toEqual([['a', 0]]);
		expect(stages(h.root)).toHaveLength(1);
	});

	it('구간이 둘인 덱은 두 구간을 띄우고 지금 구간만 보인다', async () => {
		const two: TimelineJson = { ...FOUR, segments: [segment(0, 'a'), segment(1, 'b')], stops: [stop(0, 0, 0), stop(1, 1, 1)] };
		const h = start({ timeline: two });
		h.send(deckMessage(1, 1));
		await flush();
		expect(h.replies).toEqual([{ type: 'stop', seq: 1, at: 1 }]);
		expect(h.mounts.map((m) => [m.label, m.input.phase])).toEqual([
			['a', 'idle'],
			['b', 'active']
		]);
		expect(visibleText(h.root)).toEqual(['b:구간1']);
		h.send(key('Home'));
		await flush();
		expect(h.replies.at(-1)).toEqual({ type: 'stop', seq: 1, at: 0 });
		expect(h.mounts).toHaveLength(2);
		expect(visibleText(h.root)).toEqual(['a:구간0']);
		expect(h.destroys).toEqual([]);
	});
});

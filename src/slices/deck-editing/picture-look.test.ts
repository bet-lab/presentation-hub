/** 그림의 이름이 보이는 것이 달라질 때만 바뀌고, 서버가 그 이름의 그림만 그리는지 본다. */
import { describe, expect, it } from 'vitest';
import { formatDeck, type DeckJson, type KeptTakeJson, type SegmentJson } from './format.wire.ts';
import { contentName, documentLanguage, lookName, openLook, pictureDeck, pictureUrl, readPictureWant, shownTake, type PictureWant } from './picture-look.client.ts';
import { useTakes } from './takes.client.ts';

const generation = { id: 'a'.repeat(16) };
const segment: SegmentJson = { id: 'first', scene: 'text', sceneVersion: 1, seed: 3, props: { title: '처음', box: { a: 1, b: [2] } }, part: 'old', beats: [{ at: 0.6 }] };
const base: DeckJson = {
	v: 1, id: 'demo', title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default',
	segments: [segment, { id: 'next', scene: 'gone', sceneVersion: 1, seed: 4, props: {}, beats: [] }]
};

describe('구간의 이름', () => {
	const look = (change: Partial<SegmentJson> = {}, setting: Partial<DeckJson> = {}, index = 0, made = generation) =>
		lookName({ deck: { ...base, ...setting }, generation: made }, { segment: { ...segment, ...change }, index });

	it('보이는 것이 달라질 때만 바뀌고, 쪽 번호를 그리면 차례가 바뀌어도 바뀐다', () => {
		const now = look();
		expect(now).toMatch(/^[0-9a-f]{16}$/);
		expect(look({ id: 'other', notes: '노트', part: 'p', enter: { kind: 'fade' }, beats: [{ at: 0.6, notes: '말' }] }, { title: '새 이름' }, 3)).toBe(now);
		// 쓰지 않는 버전이 늘거나 줄어도 보이는 것은 그대로다
		expect(look({ takes: [{ ...segment, id: 'old', name: '버전 1', scene: 'gone' }, { id: 'new', name: '버전 2', use: true }] })).toBe(now);
		for (const next of [
			look({ props: { title: '고침' } }), look({ seed: 99 }), look({ range: [0, 0.5] }), look({ beats: [{ at: 0.5 }] }), look({ source: '출처' }),
			look({ beats: [{ at: 0.6, dur: 900 }] }), look({ scene: 'other' }), look({ sceneVersion: 2 }),
			look({ adjust: [{ at: '/title', size: 40 }] }), look({}, { theme: 'other' }), look({}, { type: { scale: 1.1 } }),
			look({}, { canvas: { w: 1280, h: 800 } }), look({}, { pageFrame: true }), look({}, {}, 0, { id: 'next' })
		]) expect(next).not.toBe(now);
		expect(look({}, { pageFrame: true }, 1)).not.toBe(look({}, { pageFrame: true }, 0));
		// 이 구간에서 쪽 번호를 껐으면 차례가 바뀌어도 같은 그림이다
		const plain = { pageFrame: false, part: undefined } as const;
		expect(look(plain, { pageFrame: true }, 1)).toBe(look(plain, { pageFrame: true }, 0));
	});

	it('문서의 언어가 달라지는 영어 덱만 이름이 다르다', () => {
		expect(look({}, { language: 'ko' })).toBe(look());
		expect(look({}, { language: 'mixed' })).toBe(look());
		expect(look({}, { language: 'en' })).not.toBe(look());
	});

	it('열쇠의 차례만 다른 덱은 같은 이름이다', () => {
		const { beats, ...rest } = segment;
		expect(lookName({ deck: base, generation }, { segment: { beats, ...rest, props: { box: { b: [2], a: 1 }, title: '처음' } }, index: 0 })).toBe(look());
	});

	it('같은 묶음의 앞 구간이 쓴 시간이 바뀌어도 바뀐다. 뒤의 구간과 다른 묶음은 보지 않는다', () => {
		const rows = [
			{ ...segment, id: 'before', beats: [{ at: 0.5 }] }, { ...segment, id: 'apart', part: 'other' }, { ...segment, id: 'seen' },
			{ ...segment, id: 'after', beats: [{ at: 0.3 }, { at: 0.6 }] }
		];
		const look = (change: (segments: SegmentJson[]) => SegmentJson[]) => {
			const deck = { ...base, segments: change(rows) };
			const index = deck.segments.findIndex(({ id }) => id === 'seen');
			return lookName({ deck, generation }, { segment: deck.segments[index], index });
		};
		const edit = (id: string, next: Partial<SegmentJson>) => (segments: SegmentJson[]) =>
			segments.map((row) => row.id === id ? { ...row, ...next } : row);
		const now = look((segments) => segments);
		for (const change of [
			edit('before', { beats: [{ at: 0.5, dur: 900 }] }), edit('before', { beats: [] }), edit('before', { scene: 'gone' }),
			edit('before', { part: 'other' }), edit('apart', { part: 'old' }), (segments: SegmentJson[]) => segments.slice(1),
			(segments: SegmentJson[]) => segments.toReversed()
		]) expect(look(change)).not.toBe(now);
		for (const change of [
			edit('before', { seed: 9, notes: '말', beats: [{ at: 0.7, notes: '말' }] }), edit('apart', { beats: [{ at: 0.6, dur: 900 }] }),
			edit('after', { beats: [{ at: 0.6, dur: 900 }] })
		]) expect(look(change)).toBe(now);
	});
});

describe('버전의 이름과 그릴 덱', () => {
	const at = 'c'.repeat(40);
	const old: KeptTakeJson = { id: 'old', name: '버전 1', scene: 'text', at, sceneVersion: 1, seed: 5, props: { title: '앞' }, beats: [{ at: 0.2 }, { at: 1 }] };
	const own: SegmentJson = { id: 'own', scene: 'text', sceneVersion: 1, seed: 6, props: { title: '지금' }, beats: [{ at: 1 }], notes: '노트', takes: [old, { id: 'now', name: '버전 2', use: true }] };
	const linked = (id: string): SegmentJson => ({ ...segment, id, beats: [{ at: 0.5 }, { at: 1 }] });
	const deck: DeckJson = { ...base, segments: [linked('one'), own, linked('two'), linked('three')] };
	/** 옛 커밋의 장면은 묶은 이름으로 그린다 */
	const sceneOf = ({ scene, at }: { scene: string; at?: string }) => at === undefined ? scene : `${scene}@${at}`;
	const nameOf = (from: DeckJson, id: string, take?: string) => {
		const index = from.segments.findIndex((row) => row.id === id);
		const home = from.segments[index];
		const row = home.takes?.find((row) => row.id === take);
		const segment = row ? shownTake(home, row, sceneOf) : home;
		if (!segment) throw new Error('그릴 수 없다');
		return lookName({ deck: from, generation }, { segment, index });
	};

	it('버전을 바꾸기 전에 지은 이름은 바꾼 뒤에도 같다', () => {
		const segments = useTakes(deck.segments, 'own', 'old', { sceneOf, commit: null });
		if ('refused' in segments) throw new Error('바꾸지 못했다');
		const next: DeckJson = JSON.parse(formatDeck({ ...deck, segments }));
		expect(nameOf(next, 'own')).toBe(nameOf(deck, 'own', 'old'));
		expect(nameOf(next, 'own', 'now')).toBe(nameOf(deck, 'own'));
		expect(nameOf(deck, 'own', 'now')).toBe(nameOf(deck, 'own'));
		expect(nameOf(deck, 'own', 'old')).not.toBe(nameOf(deck, 'own'));
	});

	const want = (segment: string, beat: number, take?: string, from = deck) =>
		({ segment, beat, look: nameOf(from, segment, take), ...(take === undefined ? {} : { take }) });

	it('그 모습 하나만 든 덱을 준다. 쓰지 않는 버전은 싣지 않는다', () => {
		const kept = pictureDeck({ deck, generation }, want('own', 2, 'old'), sceneOf);
		expect(kept).toMatchObject({ stop: 2, deck: { id: 'demo', segments: [{ id: 'own', scene: `text@${at}`, props: { title: '앞' } }] } });
		expect(JSON.stringify(kept)).not.toMatch(/takes|지금|노트/);
		const used = pictureDeck({ deck, generation }, want('own', 1), sceneOf);
		expect(used).toMatchObject({ stop: 1, deck: { segments: [{ id: 'own', scene: 'text', props: { title: '지금' } }] } });
		expect(JSON.stringify(used)).not.toMatch(/takes|앞/);
	});

	it('다른 테마로 청하면 저장된 모습을 확인한 뒤 테마만 바꾸고, 앞 테마의 글꼴을 가리킬 수 있는 덱 전체 글자는 뺀다', () => {
		const typed: DeckJson = { ...deck, type: { scale: 1.2 } };
		const wanted = { ...want('own', 1, undefined, typed), theme: 'other' };
		expect(readPictureWant(new URL('http://hub' + pictureUrl({ id: 'demo' }, wanted)).searchParams)).toEqual(wanted);
		const drawn = pictureDeck({ deck: typed, generation }, wanted, sceneOf);
		expect(drawn).toMatchObject({ stop: 1, deck: { theme: 'other', segments: [{ id: 'own', props: { title: '지금' } }] } });
		expect(drawn).not.toHaveProperty('deck.type');
		expect(pictureDeck({ deck: typed, generation }, { ...wanted, theme: typed.theme }, sceneOf)).toMatchObject({ deck: { type: { scale: 1.2 } } });
		expect(pictureDeck({ deck: typed, generation }, { ...wanted, look: 'f'.repeat(16) }, sceneOf)).toBe('changed');
	});

	it('받는 덱의 문서 언어로 청하면 원본 덱의 언어를 그것으로 바꾸고, 모습은 저장된 덱의 언어로 확인한다', () => {
		const english: DeckJson = { ...deck, language: 'en' };
		const wanted = { ...want('own', 1, undefined, english), theme: 'other', lang: 'ko' as const };
		expect(readPictureWant(new URL('http://hub' + pictureUrl({ id: 'demo' }, wanted)).searchParams)).toEqual(wanted);
		expect(pictureDeck({ deck: english, generation }, wanted, sceneOf)).toMatchObject({ deck: { theme: 'other', language: 'ko' } });
		expect(pictureDeck({ deck: english, generation }, want('own', 1, undefined, english), sceneOf)).toMatchObject({ deck: { language: 'en' } });
		const languages: DeckJson['language'][] = ['ko', 'en', 'mixed', undefined];
		expect(languages.map(documentLanguage)).toEqual(['ko', 'en', 'ko', 'ko']);
	});

	it('이어진 구간은 앞의 것과 함께, 쪽 번호를 그리는 구간은 앞의 모두와 함께 둔다', () => {
		const three = pictureDeck({ deck, generation }, want('three', 1), sceneOf);
		expect(three).toMatchObject({ stop: 7, deck: { segments: [{ id: 'one' }, { id: 'two' }, { id: 'three' }] } });
		const paged: DeckJson = { ...deck, pageFrame: true };
		expect(pictureDeck({ deck: paged, generation }, want('two', 1, undefined, paged), sceneOf))
			.toMatchObject({ stop: 6, deck: { segments: [{ id: 'one' }, { id: 'own' }, { id: 'two' }] } });
	});

	it('저장된 덱에 청한 모습이 없으면 바뀌었다고 하고, 장면을 그릴 수 없으면 그렇다고 한다', () => {
		const ask = want('own', 0, 'old');
		const edited = { ...deck, segments: deck.segments.map((row) => row.id === 'own' ? { ...row, takes: [{ ...old, seed: 7 }, ...own.takes?.slice(1) ?? []] } : row) };
		for (const [from, asked] of [
			[edited, ask], [{ ...deck, theme: 'other' }, ask], [{ ...deck, segments: deck.segments.toSpliced(1, 1) }, ask],
			[deck, { ...ask, beat: 3 }], [deck, { ...ask, take: 'none' }], [deck, { ...ask, segment: 'none' }], [deck, { ...ask, look: '0'.repeat(16) }]
		] as const) expect(pictureDeck({ deck: from, generation }, asked, sceneOf)).toBe('changed');
		expect(pictureDeck({ deck, generation: { id: 'next' } }, ask, sceneOf)).toBe('changed');
		expect(pictureDeck({ deck, generation }, ask, () => null)).toBe('undrawable');
	});
});

describe('그림 주소', () => {
	const look = '0123456789abcdef';
	const read = (url: string | null) => url === null ? null : readPictureWant(new URL(url, 'http://hub').searchParams);

	it('지은 주소를 읽으면 청한 것이 그대로 나오고, 실험은 그 작업 공간의 주소다', () => {
		const wants: PictureWant[] = [
			{ segment: 'a', beat: 0, look }, { segment: '한글 & 자리', take: 'x=1', beat: 12, look }, { segment: 'a', take: 't', beat: 3, look, at: 'c'.repeat(40) }
		];
		for (const want of wants) expect(read(pictureUrl({ id: 'demo' }, want))).toEqual(want);
		expect(pictureUrl({ id: 'demo' }, wants[0])).toBe(`/decks/demo/picture?segment=a&beat=0&look=${look}`);
		expect(pictureUrl({ id: 'demo', workspace: 'try' }, wants[0])).toBe(`/w/try/decks/demo/picture?segment=a&beat=0&look=${look}`);
		expect(pictureUrl({ id: '../demo' }, wants[0])).toBeNull();
	});

	it('빠졌거나 두 번 적었거나 꼴이 다른 주소는 읽지 않는다', () => {
		const good = `segment=a&beat=0&look=${look}`;
		expect(readPictureWant(new URLSearchParams(good))).not.toBeNull();
		for (const bad of [
			'', 'segment=a&beat=0', `beat=0&look=${look}`, `segment=a&look=${look}`, good + '&segment=b', good + '&take=a&take=b', good + '&at=a&at=b', good + '&lang=ko&lang=en', good + '&lang=mixed',
			good.replace('beat=0', 'beat=-1'), good.replace('beat=0', 'beat=01'), good.replace('beat=0', 'beat=1.5'), good.replace(look, 'x')
		]) expect(readPictureWant(new URLSearchParams(bad)), bad).toBeNull();
	});
});

describe('그림 주소의 답', () => {
	const at = 'c'.repeat(40);
	const old: KeptTakeJson = { id: 'old', name: '버전 1', scene: 'text', at, sceneVersion: 1, seed: 5, props: { title: '앞' }, beats: [{ at: 1 }] };
	const own: SegmentJson = { id: 'own', scene: 'text', sceneVersion: 1, seed: 6, props: { title: '지금' }, beats: [], takes: [old, { id: 'now', name: '버전 2', use: true }] };
	const deck: DeckJson = { ...base, segments: [segment, own] };
	const past: DeckJson = { ...base, segments: [segment, { ...own, props: { title: '지난 판' }, takes: undefined }] };
	const manifest = { ...generation, scenes: { text: {}, [`text@${at}`]: {} } };
	const drawnScene = ({ scene, at }: { scene: string; at?: string }, { failedPins }: { failedPins: { name: string }[] }) => {
		const name = at === undefined ? scene : `${scene}@${at}`;
		return failedPins.some((pin) => pin.name === name) ? null : name;
	};
	const lost = { ok: false as const, errors: [{ rule: 'deck-not-found', path: '', message: '이 덱의 이력에 없는 판이다' }] };
	const ask = (query: string, made: Parameters<typeof openLook>[1] = manifest) => openLook(new URLSearchParams(query), made, {
		open: async () => ({ ok: true, deck, warnings: [] }),
		openAt: async (commit) => commit === at ? { ok: true, deck: past, warnings: [] } : lost,
		drawnScene, draw: async (opened, stop) => opened.ok ? { titles: opened.deck.segments.map(({ props }) => props.title), stop } : opened
	});
	const look = (segment: SegmentJson | null) => {
		if (!segment) throw new Error('그릴 수 없다');
		return lookName({ deck, generation }, { segment, index: 1 });
	};
	const now = `segment=own&beat=0&look=${look(own)}`;
	const kept = `segment=own&take=old&beat=1&look=${look(shownTake(own, old, () => `text@${at}`))}`;

	it('쓰는 모습도 남긴 버전도 지난 판도 그 모습 하나로 그린다', async () => {
		expect(await ask(now)).toEqual({ titles: ['지금'], stop: '0' });
		expect(await ask(kept)).toEqual({ titles: ['앞'], stop: '1' });
		expect(await ask(`segment=own&beat=0&look=${look(past.segments[1])}&at=${at}`)).toEqual({ titles: ['지난 판'], stop: '0' });
	});

	it('그릴 수 없으면 까닭마다 다른 상태로 답하고, 덱을 열지 못하면 까닭을 넘기되 쓰지 않는 버전의 글은 뗀다', async () => {
		expect(await ask('segment=own')).toMatchObject({ status: 400 });
		expect(await openLook(new URLSearchParams(now), undefined, {
			open: () => { throw new Error('열지 않는다'); }, openAt: () => { throw new Error('열지 않는다'); }, drawnScene, draw: async () => 'drawn'
		})).toMatchObject({ status: 503 });
		expect(await ask(now.replace(/look=.*/, 'look=' + '0'.repeat(16)))).toMatchObject({ status: 409 });
		// 청한 모습이 지난 판에만 있으면 지금 덱에서는 바뀐 것이다
		expect(await ask(`segment=own&beat=0&look=${look(past.segments[1])}`)).toMatchObject({ status: 409 });
		expect(await ask(kept, { ...manifest, failedPins: [{ name: `text@${at}`, message: '깨졌다' }] })).toMatchObject({ status: 422 });
		expect(await ask(now + '&at=' + 'd'.repeat(40))).toEqual(lost);
		const broken = { ok: false as const, errors: [{ rule: 'unknown-key', path: '/segments/1/takes/0/memo', message: '모르는 열쇠다: memo' }] };
		const answer = await openLook(new URLSearchParams(now), manifest, {
			open: async () => broken, openAt: async () => broken, drawnScene, draw: async (opened) => JSON.stringify(opened)
		});
		expect(answer).toContain('/segments/1/takes/0');
		expect(answer).not.toContain('memo');
	});
});

it('앞 장의 제외가 쪽 번호나 이어지는 시간에 영향을 줄 때만 그림 이름을 바꾼다', () => {
	const name = (skip: boolean, pageFrame = false, part?: string) => {
		const next = { ...base.segments[1], ...(part && { part }) };
		const deck = { ...base, pageFrame, segments: [skip ? { ...segment, skip: true as const } : segment, next] };
		return lookName({ deck, generation }, { segment: next, index: 1 });
	};
	expect(name(true)).toBe(name(false));
	expect(name(true, false, 'other')).toBe(name(false, false, 'other'));
	expect(name(true, true)).not.toBe(name(false, true));
	expect(name(true, false, 'old')).not.toBe(name(false, false, 'old'));
});

it('부분 강조만 다른 슬라이드를 구별하고 평문 이름은 유지한다', () => {
	const plain = contentName(segment);
	expect(contentName({ ...segment, marks: [{ at: '/title', text: '처음', bold: true }] })).not.toBe(plain);
	expect(plain).toBe('13a8e15180bcd5c8');
});

// @vitest-environment jsdom
// 화면의 꼴, 내용, 편집을 무작위로 지어 요소 하나에 적은 값이 다른 글에 걸리지 않는지 본다. 요소가 어느 칸을 보이는지는 시험이 id 로 따로
// 기억한다. 규칙을 고칠 때는 GAMES 를 서른 배로 늘리고 씨앗을 바꿔 가며 돌려 본다.
import { expect, it } from 'vitest';
import { applyEdit, type DeckJson, type JsonObject, type SceneMetaJson } from '../../src/slices/deck-editing/index.ts';
import type { ItemShift } from '../../src/slices/deck-editing/edit.client.ts';
import type { AdjustJson } from '../../src/slices/deck-editing/format.wire.ts';
import { readAdjust } from '../../src/slices/stage/deck-plan.wire.ts';
import { placeOf } from '../../src/slices/stage/element-place.client.ts';
import { createFinder, readScreen } from '../../src/slices/stage/overlay-find.client.ts';
import { InvalidValue, SceneProps } from '../../src/slices/stage/scene-input.values.ts';

const SEED = 20261225;
/** 화면의 꼴마다 두는 판의 수 */
const GAMES = 10;

// ---------- 내용 ----------

type Line = { readonly id: string; readonly text: string };
/** 글 칸 하나. 글을 고쳐도, 항목이 옮겨져도 id 는 그대로다 */
type Cell = { readonly id: string; readonly lines: readonly Line[] };
type Content = { readonly title: Cell; readonly note: Cell; readonly points: readonly Cell[]; readonly cards: readonly (readonly Cell[])[] };

const textOf = ({ lines }: Cell): string => lines.map((line) => line.text).join('\n');
const propsOf = ({ title, note, points, cards }: Content): JsonObject => ({
	title: textOf(title), note: textOf(note), points: points.map(textOf),
	cards: cards.map(([date, name, memo]) => ({ kind: 'card', date: date ? textOf(date) : '', name: name ? textOf(name) : '', memo: memo ? textOf(memo) : '' }))
});
const cellsOf = ({ title, note, points, cards }: Content): Cell[] => [title, note, ...points, ...cards.flat()];
const mapCells = ({ title, note, points, cards }: Content, change: (cell: Cell) => Cell): Content =>
	({ title: change(title), note: change(note), points: points.map(change), cards: cards.map((card) => card.map(change)) });

const text = { kind: 'text', label: '글', description: null } as const;
const list = (item: SceneMetaJson['fields'][string]) => ({ kind: 'list', description: null, item }) as const;
const meta: SceneMetaJson = {
	id: 'any', name: '아무 꼴', version: 1, kind: 'continuous', continuable: true,
	fields: {
		title: text, note: text, points: list(text),
		cards: list({ kind: 'variant', label: '카드', description: null, tag: 'kind', cases: { card: { date: text, name: text, memo: text } } })
	},
	anchors: [], beats: [1], beatDur: 700, variantOf: null
};

// ---------- 화면 ----------

type Style = (text: string) => string;
/** 장면이 강조 표시를 요소로 바꿔 그린 글 */
const marked: Style = (raw) => raw.replace(/\*\*(.+?)\*\*/gs, '<b>$1</b>').replace(/\[([^\]]+)\]/g, '<em>$1</em>').replaceAll('\n', '<br>');
/** 낱말마다 쪼개고 사이를 CSS 로 벌린 글 */
const words: Style = (raw) => raw.replace(/\*\*|[[\]]/g, '').split(/\s+/).map((word) => `<span>${word}</span>`).join('');
const show = (tag: string, cell: Cell | undefined, style: Style = marked): string => (cell ? `<${tag} id="${cell.id}">${style(textOf(cell))}</${tag}>` : '');
const all = (tag: string, cells: readonly Cell[], style?: Style): string => cells.map((cell) => show(tag, cell, style)).join('');

/** 화면의 꼴. 멈춤점마다의 그림이고, BEATS 개의 멈춤점이 있다 */
const BEATS = 4;
const SHAPES: Record<string, (content: Content, beat: number) => string> = {
	'평평한 글': ({ title, note, points }) => all('p', [title, note, ...points]),
	'목록': ({ title, note, points }) => `${show('h2', title)}${show('p', note)}<ul>${all('li', points)}</ul>`,
	'묶음 둘': ({ title, note, points }) => `<section>${all('p', [title, note])}</section><section>${all('p', points)}</section>`,
	'카드': ({ title, cards }) => `${show('p', title)}<div>${cards.map((card) => `<section>${all('p', card)}</section>`).join('')}</div>`,
	'하나씩 더하는 목록': ({ title, points }, beat) => `${show('p', title)}<ul>${all('li', points.slice(0, beat + 1))}</ul>`,
	'위에 쌓는 목록': ({ title, points }, beat) => `${show('p', title)}<ul>${all('li', points.slice(0, beat + 1).toReversed())}</ul>`,
	'도입 글이 사라지는 화면': ({ title, note, points }, beat) => all('p', beat === 0 ? [title, note] : [title, ...points.slice(0, beat)]),
	'앞뒤만 보이는 창': ({ title, points }, beat) => `${show('p', title)}<ul>${all('li', points.slice(Math.max(0, beat - 1), beat + 2))}</ul>`,
	'번호를 붙인 목록': ({ title, points }, beat) =>
		`${show('p', title)}<ol>${points.slice(0, beat + 1).map((cell, index) => show('li', cell, (raw) => `${index + 1}. ${marked(raw)}`)).join('')}</ol>`,
	'번호를 따로 그린 목록': ({ title, points }) =>
		`${show('p', title)}<ol>${points.map((cell, index) => `<li><i>${index + 1}</i>${show('span', cell)}</li>`).join('')}</ol>`,
	'번호를 글 곁에 붙인 목록': ({ title, points }, beat) =>
		`${show('p', title)}<ol>${points.slice(0, beat + 1).map((cell, index) => show('li', cell, (raw) => `<i>${index + 1}</i>${marked(raw)}`)).join('')}</ol>`,
	'자리를 적은 카드': ({ title, note, cards }, beat) =>
		`${show('p', title)}<div>${cards.slice(0, beat).map((card, index) => `<section data-object-from="/cards/${index}">${all('p', card)}</section>`).join('')}</div>${show('p', note)}`,
	'한 자리의 인용': ({ title, points }, beat) => `${show('p', title)}${show('blockquote', points[beat], (raw) => `“${marked(raw)}”`)}`,
	'한 자리의 제목': ({ note, points }, beat) => `${show('p', note)}${show('h1', points[beat])}`,
	'낱말마다 쪼갠 글': ({ title, note, points }, beat) => all('p', [title, note, ...points.slice(0, beat + 1)], words),
	'묶음 안의 글': ({ title, note, points }) => `${all('p', [title, note])}<ul>${points.map((cell) => `<li>${show('b', cell)}</li>`).join('')}</ul>`,
	'줄마다 그린 글': ({ title, note, points }) =>
		[title, note, ...points].map(({ lines }) => `<div>${lines.map((line) => `<p id="${line.id}">${marked(line.text)}</p>`).join('')}</div>`).join('')
};

const draw = (html: string): Element => {
	const root = document.createElement('div');
	root.innerHTML = html;
	return root;
};

// ---------- 무작위 ----------

/** 씨앗이 같으면 같은 차례의 수를 낸다(mulberry32) */
function dice(seed: number) {
	let state = seed;
	const roll = (): number => {
		state = (state + 0x6D2B79F5) | 0;
		let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
		mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
		return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
	};
	const below = (count: number): number => Math.floor(roll() * count);
	return {
		below, chance: (odds: number): boolean => roll() < odds,
		one: <Item>(items: readonly Item[]): Item => {
			const item = items[below(items.length)];
			if (item === undefined) throw new Error('고를 것이 없다');
			return item;
		}
	};
}
type Dice = ReturnType<typeof dice>;

/** 낱말 다섯 가지. 표시를 걷거나 조각만 보면 서로 같은 글이 되는 것이 섞여 있다 */
const REPEATED = ['가', '나', '**가** 나', '데이터 센터', '[데이터] 센터'];
/** 숫자만 다른 글과, 번호를 붙이면 다른 수로 읽힐 수 있는 글 */
const AMOUNTS = ['200억 원', '300억 원', '3,200억 원', '5%', '**5%** 절감'];
const letters = (count: number): string => [...String(count)].map((digit) => '봄산강별꽃숲길돌빛물'[Number(digit)]).join('');

function play(random: Dice, shape: (content: Content, beat: number) => string, repeated: readonly string[] | null) {
	let count = 0;
	const next = (): string => `n${++count}`;
	const word = (): string => {
		if (repeated) return random.one(repeated);
		const own = `말${letters(++count)}`;
		return random.chance(0.3) ? `**${own}** 뜻${letters(count)}` : own;
	};
	const cell = (): Cell => ({ id: next(), lines: Array.from({ length: random.chance(0.15) ? 2 : 1 }, () => ({ id: next(), text: word() })) });
	const card = (): Cell[] => [cell(), cell(), cell()];
	const some = <Item>(make: () => Item): Item[] => Array.from({ length: 2 + random.below(3) }, make);

	const start: Content = { title: cell(), note: cell(), points: some(cell), cards: some(card) };
	const beat = random.below(BEATS);
	const picked = random.one([...draw(shape(start, beat)).querySelectorAll('[id]')].map(({ id }) => id));

	/** 편집 하나. list 를 말하지 않은 편집은 어느 항목이 어디로 갔는지 알 수 없다 */
	const edit = (content: Content): { content: Content; list?: ItemShift & { at: string }; isSilent?: boolean } => {
		const cells = cellsOf(content);
		const mine = cells.find((one) => one.id === picked || one.lines.some((line) => line.id === picked));
		const same = cells.filter((one) => mine && textOf(one) === textOf(mine));
		const target = same.length > 0 && random.chance(0.5) ? random.one(same) : random.one(cells);
		const rewrite = (one: Cell): Cell => {
			const at = random.below(one.lines.length);
			// 줄을 고른 칸이 한 줄로 줄면 값은 칸의 온 글을 따라가므로, 다시 여러 줄이 되면 줄마다 그린 화면에서 찾지 못한다
			const grows = random.chance(0.1) && (repeated !== null || !one.lines.some(({ id }) => id === picked));
			const more = one.lines.length > 1 || grows ? random.below(4) : 0;
			if (more === 1) return { ...one, lines: one.lines.toSpliced(at, 0, { id: next(), text: word() }) };
			if (more === 2 && one.lines.length > 1) return { ...one, lines: one.lines.toSpliced(at, 1) };
			const text = repeated && random.chance(0.1) ? '' : word();
			return { ...one, lines: one.lines.map((line, index) => (index === at ? { ...line, text } : line)) };
		};
		const reword = (now: Content): Content => {
			if (same.length > 1 && random.chance(0.2)) {
				const text = word();
				return mapCells(now, (one) => (same.some(({ id }) => id === one.id) ? { ...one, lines: [{ id: one.lines[0]?.id ?? '', text }] } : one));
			}
			return mapCells(now, (one) => (one.id === target.id ? rewrite(one) : one));
		};
		if (random.chance(0.5)) return { content: reword(content) };

		const change = <Item>(items: readonly Item[], make: () => Item, at: string, place: (items: readonly Item[]) => Content) => {
			const from = random.below(items.length);
			const held = items.findIndex((item) => JSON.stringify(item).includes(`"${target.id}"`));
			const index = held !== -1 && random.chance(0.4) ? held : from;
			const kind = random.below(3);
			const to = random.below(items.length);
			const moved = items.toSpliced(index, 1);
			const now = place(kind === 0 ? items.toSpliced(from, 0, make()) : kind === 1 ? moved : moved.toSpliced(to, 0, ...items.slice(index, index + 1)));
			const list = kind === 0 ? { at, insert: from } : kind === 1 ? { at, remove: index } : { at, move: [index, to] satisfies [number, number] };
			if (random.chance(0.15)) return { content: reword(now), list };
			// 똑같은 항목끼리 옮긴 것은 말하지 않으면 바뀐 것이 없는 편집이다
			const isSilent = repeated && random.chance(0.1) && JSON.stringify(propsOf(now)) !== JSON.stringify(propsOf(content));
			return { content: now, ...(isSilent ? { isSilent } : { list }) };
		};
		const { points, cards } = content;
		if (points.length === 0 || (cards.length > 0 && cards.flat().some(({ id }) => id === target.id))) return change(cards, card, '/cards', (next) => ({ ...content, cards: next }));
		return change(points, cell, '/points', (next) => ({ ...content, points: next }));
	};
	const states = [{ content: start, isSilent: false }, edit(start)];
	if (random.chance(0.6)) states.push(edit(states[1]?.content ?? start));
	return { beat, picked, states };
}
type Game = ReturnType<typeof play>;

// ---------- 판정 ----------

const squeeze = (raw: string): string => raw.replace(/\s+/g, '');
/** 자식 차례로 적은 값과 차례, 태그, 형제의 수, 글이 모두 같은 요소인지 */
function isAlike(root: Element, element: Element, { at, tag, of, text }: AdjustJson): boolean {
	const orders: number[] = [];
	for (let one = element; one !== root && one.parentElement; one = one.parentElement) orders.unshift([...one.parentElement.children].indexOf(one) + 1);
	const alike = [...(element.parentElement?.children ?? [])].filter((other) => other.localName === tag).length;
	return orders.join('/') === at && element.localName === tag && alike === of && text !== undefined && squeeze(text) === squeeze(element.textContent);
}

/** 멈춤점마다 찾아 본 수와, 정답과 다른 것마다의 이야기 */
type Tally = {
	looks: number;
	/** 다른 글에 걸렸다 */
	readonly wrong: string[];
	/** 다른 글에 걸렸지만 차례, 태그, 형제의 수, 글이 모두 같아 가릴 수 없다 */
	readonly alike: string[];
	/** 글을 뺀 값이 다른 멈춤점의 같은 자리에 선 글에 걸렸다 */
	readonly textless: string[];
	/** 요소가 보이는데 걸리지 않았다 */
	readonly missed: string[];
	/** 어느 글의 값인지 잃었다 */
	readonly forgotten: string[];
	/** 글이 남아 있는데 값이 지워졌다 */
	readonly dropped: string[];
};

function judge(shape: (content: Content, beat: number) => string, { beat: made, picked, states }: Game, tally: Tally, name: string): void {
	const [first, ...rest] = states;
	if (!first) return;
	const screen = readScreen(draw(shape(first.content, made)));
	const seen = screen.all.find(({ element }) => element.id === picked);
	const read = SceneProps.parse(propsOf(first.content));
	if (!seen || read instanceof InvalidValue) throw new Error('시험의 화면이 틀렸다');
	const placed = seen.full.trim() === '' ? null : placeOf(screen, seen, read, true);
	if (placed === null) return;
	let deck: DeckJson = {
		id: 'deck', v: 1, title: '덱', canvas: { w: 1280, h: 720 }, theme: 'day',
		segments: [{ id: 'a', scene: 'any', sceneVersion: 1, seed: 1, props: propsOf(first.content), beats: [{ at: 1 }], adjust: [{ ...placed.place, size: 40 }] }]
	};
	const told: string[] = [`${name} 멈춤점 ${made}`];
	/** 칸의 자리로 적은 값은 그 칸의 글 모두의 값이다. 자식 차례로 적은 값은 고른 글 하나의 값이다 */
	const mine = (content: Content, element: Element): boolean => {
		const inside = [element.closest('[id]')?.id ?? [...element.querySelectorAll('[id]')].map(({ id }) => id)].flat();
		const cell = cellsOf(content).find((one) => one.id === picked || one.lines.some((line) => line.id === picked));
		const ids = placed.place.at.startsWith('/') && cell ? [cell.id, ...cell.lines.map(({ id }) => id)] : [picked];
		return inside.length > 0 && inside.every((id) => ids.includes(id));
	};
	const look = (content: Content): void => {
		const item = deck.segments[0]?.adjust?.[0];
		told.push(`${shape(content, made)} ${JSON.stringify(item)}`);
		const cells = cellsOf(content);
		const lives = cells.some((one) => one.id === picked || one.lines.some((line) => line.id === picked));
		if (!item) {
			if (lives) tally.dropped.push(told.join('\n  '));
			return;
		}
		if (item.of === 0) tally.forgotten.push(told.join('\n  '));
		const adjust = readAdjust([item]);
		const props = SceneProps.parse(propsOf(content));
		if (adjust instanceof InvalidValue || props instanceof InvalidValue) throw new Error('무대가 읽지 못하는 값이다');
		const find = createFinder(adjust, props);
		for (let at = 0; at < BEATS; at++) {
			const root = draw(shape(content, at));
			const [found = []] = find(readScreen(root));
			tally.looks++;
			const other = found.find(({ element }) => !mine(content, element));
			const story = () => [...told, `멈춤점 ${at}: ${root.innerHTML} → ${found.map(({ element }) => element.outerHTML).join(' ')}`].join('\n  ');
			if (other && isAlike(root, other.element, item)) tally.alike.push(story());
			else if (other && item.text === undefined && !item.at.startsWith('/') && at !== made) tally.textless.push(story());
			else if (other) tally.wrong.push(story());
			else if (found.length === 0 && root.querySelector(`#${picked}`)?.textContent.trim()) tally.missed.push(story());
		}
	};
	look(first.content);
	for (const { content, isSilent, ...more } of rest) {
		// 칸의 자리는 번호로 부르므로, 말하지 않고 끼우거나 옮기면 같은 글이 든 다른 항목과 가릴 수 없다
		if (isSilent && placed.place.at.startsWith('/')) return;
		const result = applyEdit(deck, { kind: 'setProps', id: 'a', props: propsOf(content), ...more }, { scenes: [meta] });
		if (!result.ok) throw new Error(JSON.stringify(result));
		deck = result.deck;
		look(content);
	}
}

function run(repeated: readonly string[] | null): Tally {
	const random = dice(SEED);
	const tally: Tally = { looks: 0, wrong: [], alike: [], textless: [], missed: [], forgotten: [], dropped: [] };
	for (let game = 0; game < GAMES; game++) {
		// 번호 곁의 글에 강조가 들면 그 글만 담은 요소가 없어 칸의 자리로는 찾지 못한다
		for (const [name, shape] of Object.entries(SHAPES)) if (repeated || name !== '번호를 글 곁에 붙인 목록') judge(shape, play(random, shape, repeated), tally, name);
	}
	return tally;
}

it.each([['낱말', REPEATED], ['금액', AMOUNTS]])('같은 글이 자주 겹치는 내용에서 값은 다른 글에 걸리지 않는다: %s', (_, repeated) => {
	const { looks, wrong, dropped, alike, textless } = run(repeated);
	expect(wrong.slice(0, 3)).toEqual([]);
	expect(dropped.slice(0, 3)).toEqual([]);
	expect(alike.length + textless.length).toBeLessThan(looks * 0.03);
});

it('글이 겹치지 않는 내용에서는 글을 고치고 항목을 끼우고 지우고 옮겨도 그 요소를 따라간다', () => {
	const { wrong, dropped, missed, forgotten, alike, textless } = run(null);
	expect([wrong, dropped, missed, forgotten, alike, textless].flat().slice(0, 3)).toEqual([]);
});

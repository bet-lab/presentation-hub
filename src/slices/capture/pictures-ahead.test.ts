/** 그림을 미리 찍는 차례. 언제 시작하고, 무엇을 다시 묻지 않고, 언제 멈추는지를 정한다. */
import { afterEach, expect, it, vi } from 'vitest';
import type { ReadThumbnail } from './ports.ts';
import { createPicturesAhead } from './pictures-ahead.server.ts';

/** names 는 찍을 차례다. 첫 null 까지는 장면이고, null 은 덱 카드, 그 뒤는 그 덱의 슬라이드다 */
type Given = { names: (string | null)[]; enabled?: boolean; size?: number | null; allowed?: () => Promise<boolean>; budget?: number; listed?: () => void; shot?: (at: number) => Promise<void> };
const started: ReturnType<typeof createPicturesAhead>[] = [];
afterEach(() => { for (const pass of started.splice(0)) pass.close(); });

/** 찍는 쪽은 받은 read 를 불러 입력을 확인한다. 시험은 그때 이름을 적는다 */
function start(given: Given) {
	const asked: (string | null)[] = [];
	let passes = 0;
	const open = (name: string | null): ReadThumbnail => async () => { asked.push(name); return { status: 503, message: '시험에서는 읽지 않는다' }; };
	const card = () => given.names.includes(null) ? given.names.indexOf(null) : given.names.length;
	const named = (names: (string | null)[]) => names.map((name) => ({ id: String(name), name: String(name), query: { segment: String(name) } }));
	const pass = createPicturesAhead({
		enabled: given.enabled ?? true, settleMs: 5, recheckMs: 5, budget: given.budget, allowed: given.allowed ?? (async () => true),
		ahead: async (picture) => {
			await picture(false);
			await given.shot?.(asked.length);
			return given.size === undefined ? 1 : given.size;
		},
		listed: {
			lists: async () => {
				passes++;
				given.listed?.();
				return { scenes: named(given.names.slice(0, card())), decks: given.names.slice(card(), card() + 1).map(() => ({ id: 'deck' })) };
			},
			slides: async () => named(given.names.slice(card() + 1)),
			scene: open, cover: () => open(null), slide: (_, { segment }) => open(segment)
		}
	});
	started.push(pass);
	return { pass, asked, passes: () => passes };
}

it('받은 차례대로 묻고, 한 번 본 이름은 다음 차례에 다시 묻지 않는다. 이름이 없는 그림은 늘 묻는다', async () => {
	const names: (string | null)[] = ['a', null, 'b'];
	const { pass, asked, passes } = start({ names });
	pass.changed();
	await vi.waitFor(() => expect(asked).toEqual(['a', null, 'b']));
	names.splice(2, 1, 'c');
	pass.changed();
	await vi.waitFor(() => expect(asked).toEqual(['a', null, 'b', null, 'c']));
	// 앞 차례의 목록에서 빠진 이름은 잊는다. 그 사이 캐시에서 지워졌을 수 있다
	names.push('b');
	pass.changed();
	await vi.waitFor(() => expect(asked).toEqual(['a', null, 'b', null, 'c', null, 'b']));
	expect(passes()).toBe(3);
});

it('장면, 덱 카드, 덱마다의 슬라이드 차례로 찍고, 덱은 제 차례가 왔을 때 읽는다', async () => {
	const asked: string[] = [];
	const slides: Record<string, string[]> = { first: ['a1'], second: ['b1'] };
	const open = (name: string): ReadThumbnail => async () => { asked.push(name); return { status: 503, message: '시험에서는 읽지 않는다' }; };
	const pass = createPicturesAhead({
		enabled: true, settleMs: 0, allowed: async () => true,
		ahead: async (picture) => {
			await picture(false);
			// 첫 덱을 찍는 사이 다음 덱을 고쳤다
			if (asked.at(-1) === 'slide:a1') slides.second = ['b2'];
			return 1;
		},
		listed: {
			lists: async () => ({ scenes: [{ id: 'scene', name: 's' }], decks: [{ id: 'first' }, { id: 'second' }] }),
			slides: async (deck) => slides[deck].map((segment) => ({ name: segment, query: { segment } })),
			scene: (id) => open(`scene:${id}`), cover: (id) => open(`cover:${id}`), slide: (_, { segment }) => open(`slide:${segment}`)
		}
	});
	started.push(pass);
	pass.changed();
	await vi.waitFor(() => expect(asked).toEqual(['scene:scene', 'cover:first', 'cover:second', 'slide:a1', 'slide:b2']));
});

it('세대와 덱이 바뀐 알림만 듣고, 꺼 두면 아무 알림에도 훑지 않는다', async () => {
	const { pass, passes } = start({ names: ['a'] });
	const off = start({ names: ['a'], enabled: false });
	for (const event of ['finals', 'requests', 'library', 'sync']) pass.heard(event);
	for (const event of ['build', 'decks']) off.pass.heard(event);
	off.pass.changed();
	await new Promise((resolve) => setTimeout(resolve, 40));
	expect([passes(), off.passes()]).toEqual([0, 0]);
	pass.heard('build');
	await vi.waitFor(() => expect(passes()).toBe(1));
	pass.heard('decks');
	await vi.waitFor(() => expect(passes()).toBe(2));
});

it('훑는 동안 온 알림은 몇 번이든 끝난 뒤 한 번만 더 훑게 한다', async () => {
	const release = Promise.withResolvers<void>();
	const { pass, asked, passes } = start({ names: ['a', 'b'], shot: async (at) => { if (at === 1) await release.promise; } });
	pass.changed();
	await vi.waitFor(() => expect(asked).toEqual(['a']));
	for (let at = 0; at < 5; at++) pass.changed();
	release.resolve();
	await vi.waitFor(() => expect(passes()).toBe(2));
	await new Promise((resolve) => setTimeout(resolve, 60));
	expect(passes()).toBe(2);
	expect(asked).toEqual(['a', 'b']);
});

it('기기에 부담을 줄 수 없는 동안에는 덱도 열지 않고, 풀리면 시작한다. 찍는 도중에도 다시 확인한다', async () => {
	let battery = true;
	const { pass, asked, passes } = start({
		names: ['a', 'b'], allowed: async () => !battery,
		shot: async (at) => {
			if (at !== 1) return;
			battery = true;
			await new Promise((resolve) => setTimeout(resolve, 20));
		}
	});
	pass.changed();
	await new Promise((resolve) => setTimeout(resolve, 60));
	expect(passes()).toBe(0);
	battery = false;
	await vi.waitFor(() => expect(asked).toEqual(['a']));
	await new Promise((resolve) => setTimeout(resolve, 60));
	expect(asked).toEqual(['a']);
	battery = false;
	await vi.waitFor(() => expect(asked).toEqual(['a', 'b']));
});

it('입력이 바뀌어 찍지 못한 그림은 다음 차례에 다시 묻는다', async () => {
	const { pass, asked } = start({ names: ['a', 'b'], size: null });
	pass.changed();
	await vi.waitFor(() => expect(asked).toEqual(['a', 'b']));
	pass.changed();
	await vi.waitFor(() => expect(asked).toEqual(['a', 'b', 'a', 'b']));
});

it('갖춘 그림의 합이 한도를 넘으면 그 차례를 멈춘다. 이미 본 그림의 크기도 센다', async () => {
	const names = ['a', 'b', 'c', 'd'];
	const { pass, asked, passes } = start({ names, size: 10, budget: 25 });
	pass.changed();
	await vi.waitFor(() => expect(passes()).toBe(1));
	await vi.waitFor(() => expect(asked).toEqual(['a', 'b', 'c']));
	pass.changed();
	await vi.waitFor(() => expect(passes()).toBe(2));
	await new Promise((resolve) => setTimeout(resolve, 30));
	expect(asked).toEqual(['a', 'b', 'c']);
});

it('목록을 읽지 못하면 까닭을 적고, 다음 알림에서 다시 훑는다', async () => {
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	let broken = true;
	const { pass, asked } = start({ names: ['a'], listed: () => { if (broken) throw new Error('반영하는 중이다'); } });
	pass.changed();
	await vi.waitFor(() => expect(warn).toHaveBeenCalledOnce());
	broken = false;
	pass.changed();
	await vi.waitFor(() => expect(asked).toEqual(['a']));
	warn.mockRestore();
});

it('닫으면 남은 그림을 찍지 않고, 그 뒤의 알림도 받지 않는다', async () => {
	const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
	const release = Promise.withResolvers<void>();
	const { pass, asked } = start({ names: ['a', 'b'], shot: () => release.promise });
	pass.changed();
	await vi.waitFor(() => expect(asked).toEqual(['a']));
	pass.close();
	release.resolve();
	pass.changed();
	await new Promise((resolve) => setTimeout(resolve, 30));
	expect(asked).toEqual(['a']);
	expect(warn).not.toHaveBeenCalled();
	warn.mockRestore();
});

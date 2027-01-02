/** 글을 바꿀 수 있는 경계, 선택한 글 이외의 보존과 실제 기기 기록의 장애·보관 한도를 검사한다. */
import { randomUUID } from 'node:crypto';
import type * as Fs from 'node:fs';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as v from 'valibot';
import { expect, it, onTestFinished, vi } from 'vitest';
import { sceneMeta } from '@presentation-hub/scene-kit/core';
import freeLayout from '../../src/scenes/free-layout/scene.ts';
import twoColumn from '../../src/scenes/two-column/scene.ts';
import type { NoteRequest } from '../../src/slices/content-landing/command-note.wire.ts';
import { NoteInput } from '../../src/slices/content-landing/note-request-action.server.ts';
import { openNotes, type NoteRow } from '../../src/slices/content-landing/note-request-store.server.ts';
import { appliedAt, bindLegacy, noteSource, proposalFor, screenAt, visible, type NoteDeck } from '../../src/slices/content-landing/note-request-target.server.ts';

const tag = '"' + '3'.repeat(64) + '"';
const note = { segment: 0, beat: 0, field: 'notes', scope: 'both', prompt: '다듬기', start: 0, end: 0 } as const;

/** 재시동 전후의 같은 파일에서 장치 번호만 달라진 상황을 만든다. */
const remounted = vi.hoisted(() => new Set<string>());
vi.mock('node:fs', async (original) => {
	const fs = await original<typeof Fs>();
	return {
		...fs,
		lstatSync(...args: Parameters<typeof Fs.lstatSync>) {
			const stat = fs.lstatSync(...args);
			if (stat && typeof stat.dev === 'bigint' && remounted.has(String(args[0]))) stat.dev += 1n;
			return stat;
		}
	};
});

/** 폴더와 파일이 같은 기기라 해도 작업 사본 교체와 보관 데이터의 수명이 다르다. */
function storage() {
	const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'hub-notes-'));
	onTestFinished(() => rmSync(root, { recursive: true, force: true }));
	const gitDir = join(root, 'live', '.git');
	mkdirSync(gitDir, { recursive: true });
	const place = { root: join(root, 'live'), gitDir, commonDir: gitDir, branch: 'main' };
	const home = join(root, 'data');
	const dir = join(home, 'note-requests');
	return { home, dir, place, open: (now = 0, version = tag) => openNotes(home, place, 'demo', version, now) };
}

/** 최초 발급한 유효한 요청 한 건이다. */
function pending(): NoteRow {
	return {
		owner: 'local', segmentId: 'a', updated: 0, item: {
			...note, id: randomUUID(), revision: 1, state: 'pending', source: '대본', title: '제목', props: { title: '제목' }, stale: false, tag
		}
	};
}

it('현재 장면 판의 최상위 글 칸만 제안할 수 있고, 미디어와 선택 항목·선언하지 않은 키는 제외한다', () => {
	const deck: NoteDeck = {
		tag, deck: {
			title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default',
			segments: [{
				id: 'a', scene: 'story', sceneVersion: 2, beats: [], notes: '대본',
				props: { title: '제목', clip: 'media:abc', blank: '', align: 'left', secret: '처리 정보', nested: { title: '작은 제목' } }
			}]
		},
		scenes: { scenes: [{
			id: 'story', version: 2, fields: {
				title: { kind: 'text' }, clip: { kind: 'text' }, blank: { kind: 'media' }, align: { kind: 'select' }, nested: { kind: 'list' }
			}
		}] }
	};
	expect(noteSource(deck, note)?.props).toEqual({ title: '제목' });
	expect(noteSource({ ...deck, scenes: undefined }, { ...note, scope: 'screen' })).toBeNull();
	expect(proposalFor(pending().item, { props: { title: 'media:abc' }, reason: '그림' })).toBeNull();
});

it('여러 길이의 UTF-16 선택 부분을 바꾸어도 앞뒤 글자와 다른 화면 칸을 보존한다', () => {
	let seed = 29;
	for (let i = 0; i < 128; i++) {
		seed = (seed * 16807) % 2147483647;
		const prefix = '🟢시작'.repeat(seed % 9);
		const suffix = '끝🟩'.repeat(seed % 7);
		const selected = '가🧵'.repeat(1 + seed % 5);
		const draft = { ...note, start: prefix.length, end: prefix.length + selected.length };
		const item: NoteRequest = { ...pending().item, ...draft, source: prefix + selected + suffix };
		const next = proposalFor(item, { reason: '표현', note: '💡', props: { title: '제목' } });
		expect(next, String(seed)).toEqual({ reason: '표현', note: prefix + '💡' + suffix });
		const send = { action: 'send', id: item.id, draft, tag };
		expect(v.is(NoteInput, JSON.parse(JSON.stringify(send))), String(seed)).toBe(true);
		expect(v.is(NoteInput, { ...send, draft: { ...draft, start: -seed } }), String(seed)).toBe(false);
	}
});

it('재시동 뒤 장치 번호만 달라지면 기록을 이어 읽고, 교체된 사본과 저장 도중 바뀐 위치는 거절한다', () => {
	const store = storage();
	onTestFinished(() => remounted.clear());
	const queue = store.open();
	const row = pending();
	queue.rows.push(row);
	expect(queue.save(row.item.id)).toBe(true);

	remounted.add(store.place.gitDir);
	const restored = store.open();
	expect(restored.rows).toEqual([row]);
	expect(restored.save(row.item.id)).toBe(true);
	expect(readdirSync(store.dir)).toHaveLength(1);

	const live = store.open();
	remounted.add(store.dir);
	expect(() => live.save(row.item.id)).toThrow();
	renameSync(store.place.gitDir, join(store.place.root, 'previous'));
	mkdirSync(store.place.gitDir);
	expect(store.open().rows).toEqual([]);
});

it('128건까지 보존하고 30일 지난 옛 판만 한도에 닿을 때 정리한다', () => {
	const store = storage();
	const queue = store.open();
	const first = pending();
	queue.rows.push(first, ...Array.from({ length: 127 }, pending));
	expect(queue.save(first.item.id)).toBe(true);
	const latest = pending();
	const nextVersion = '"' + '4'.repeat(64) + '"';
	latest.item.tag = nextVersion;
	const month = 30 * 86_400_000;
	for (const [ms, version] of [[month - 1, nextVersion], [month, tag]] as const) {
		const next = store.open(ms, version);
		next.rows.push(latest);
		expect(next.save(latest.item.id)).toBe(false);
	}
	const next = store.open(month, nextVersion);
	next.rows.push(latest);
	expect(next.save(latest.item.id)).toBe(true);
	const restored = store.open(month, nextVersion);
	expect(restored.rows).toHaveLength(128);
	expect(restored.rows.at(-1)?.item.id).toBe(latest.item.id);
	expect(restored.retired).toContain(first.item.id);
});

it('다른 판의 파일을 덮어쓰거나, 기밀 기록을 링크 또는 콘텐츠 저장소 아래에 두지 않는다', () => {
	const store = storage();
	const queue = store.open();
	const row = pending();
	queue.rows.push(row);
	expect(queue.save(row.item.id)).toBe(true);
	const file = join(store.dir, readdirSync(store.dir)[0]);
	const next = store.open();
	writeFileSync(file, '{"v":2}');
	expect(() => next.save(row.item.id)).toThrow();
	expect(() => store.open()).toThrow();
	expect(readFileSync(file, 'utf8')).toBe('{"v":2}');
	rmSync(store.dir, { recursive: true });
	symlinkSync(store.place.root, store.dir, 'dir');
	expect(() => store.open()).toThrow();
	expect(() => openNotes(join(store.place.root, 'child'), store.place, 'demo', tag, 0)).toThrow();
	expect(readdirSync(store.place.root)).toEqual(['.git']);
});

it('구간을 나눈 도착 진행도와 활성 버전·화면·원문을 고정하고 다른 멈춤점의 편집은 허용한다', () => {
	const row = {
		id: 'a', scene: 'title', sceneVersion: 1, notes: '대본', range: [0.25, 1] as const,
		props: { title: '제목', code: 12 }, beats: [{ at: 0.6, notes: '보충' }]
	};
	const current: NoteDeck = {
		tag, deck: { title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default', segments: [row] },
		scenes: { scenes: [{ id: 'title', version: 1, fields: { title: { kind: 'text' } } }] }
	};
	const record = { ...pending(), anchor: noteSource(current, note)?.anchor };
	const moved = (change: object) => visible(record, {
		...current, tag: '"' + '4'.repeat(64) + '"', deck: { ...current.deck, segments: [{ ...row, ...change }] }
	});
	expect(moved({ beats: [] })).toMatchObject({ progress: 0.25, stale: false });
	expect(moved({ range: [0, 1] })).toMatchObject({ stale: true, missing: true });
	for (const change of [{ scene: 'alt' }, { sceneVersion: 2 }, { seed: 2 }, { take: 'another' }, { notes: '수정' },
		{ props: { code: 13, title: '제목' } }, { props: { title: '새 제목', code: 12 } }]) {
		expect(moved(change).stale).toBe(true);
	}
});

it('제안하는 화면 칸은 글 목록의 낱줄과 자유 배치의 글 상자 본문만 넓히고, 승인한 낱줄 이외에는 값을 지킨다', () => {
	const scenes = { scenes: [sceneMeta(twoColumn), sceneMeta(freeLayout)] };
	const props = { points: ['첫째', '둘째', 'media:bad'], title: '두 단', caption: '설명' };
	const segment = { id: 'a', scene: 'two-column', sceneVersion: 1, props, notes: '대본', beats: [] };
	const columns = screenAt(segment, scenes);
	expect(columns.labels).toEqual({ 'points[0]': '요점 1', 'points[1]': '요점 2', title: '제목', caption: '그림 설명' });
	const boxes: Record<string, string>[] = [{ kind: 'text', text: '말풍선' }, { kind: 'image', alt: '그림', text: '무시' }];
	const free = screenAt({ ...segment, scene: 'free-layout', sceneVersion: 3, props: { boxes } }, scenes);
	expect(free.labels).toEqual({ 'boxes[0].text': '글 상자 1' });
	expect(free.props).toEqual({ 'boxes[0].text': '말풍선' });
	const current: NoteDeck = {
		tag, scenes, deck: { title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default', segments: [segment] }
	};
	const record = pending();
	record.anchor = noteSource(current, note)?.anchor;
	record.item.props = columns.props;
	record.item.proposal = { reason: '요점 강조', props: { 'points[1]': '두 번째', title: '요점' } };
	const saved = (points: string[], caption = props.caption) => ({
		...current, deck: { ...current.deck, segments: [{ ...segment, props: { ...props, points, caption } }] }
	});
	const next = props.points.with(1, '둘');
	const accepted = { props: { 'points[1]': '둘' } };
	expect(appliedAt(saved(next), record, 'screen', accepted)).toBeTruthy();
	expect(appliedAt(saved(next), record, 'screen')).toBeNull();
	expect(appliedAt(saved(next.with(0, '하나')), record, 'screen', accepted)).toBeNull();
	expect(appliedAt(saved(next, '새 설명'), record, 'screen', { props: { ...accepted.props, caption: '새 설명' } })).toBeNull();
	expect(appliedAt(saved(next.with(2, 'media:other')), record, 'screen', accepted)).toBeNull();
});

it('이전 저장 형식도 읽고 덱의 판까지 바뀌어 진행도를 알 수 없으면 다른 자리를 대신 고르지 않는다', () => {
	const store = storage();
	const queue = store.open();
	const old = pending();
	queue.rows.push(old);
	expect(queue.save(old.item.id)).toBe(true);
	const row = store.open().rows[0];
	expect(row).toEqual(old);
	const current: NoteDeck = {
		tag, scenes: { scenes: [{ id: 'title', version: 1, fields: { title: { kind: 'text' } } }] },
		deck: { title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default',
			segments: [{ id: 'a', scene: 'title', sceneVersion: 1, props: { title: '제목' }, notes: '대본', beats: [] }] }
	};
	expect(visible(row, current)).toMatchObject({ segmentId: 'a', progress: 0, stale: false });
	const next = { ...current, tag: '"' + '5'.repeat(64) + '"' };
	expect(visible(row, next)).toMatchObject({ missing: true, stale: true });
	bindLegacy(row, next);
	expect(row.anchor).toBeUndefined();
	expect(visible({ ...row, item: { ...row.item, state: 'reply', proposal: { reason: '다듬음', note: '수정' } } }, current))
		.toMatchObject({ stale: true, segmentId: 'a', progress: 0 });
	bindLegacy(row, current);
	expect(visible(row, next)).toMatchObject({ stale: false, tag: next.tag, revision: 1, progress: 0 });
});

import { describe, expect, it } from 'vitest';
import { requestSyncStatus } from './sync-status.client.ts';
import { checkReason, syncExplanation } from './sync-status-copy.client.ts';
import { readSyncSnapshot, type SyncReport } from './sync-status.wire.ts';

const date = '2026-12-22T00:00:00Z';
const ready = { report: null, lastSyncedAt: null, running: false };
const valid = { sync: ready, writeBlocked: false };

describe('sync status boundary', () => {
	it('accepts disabled and independent cleanup while omitting unknown and unsafe fields', () => {
		expect(readSyncSnapshot({ sync: null, writeBlocked: false })).toEqual({ sync: null, writeBlocked: false, cleanup: null });
		const entry = { category: 'cache', name: 'cache/bake/pages', deletedAt: date };
		const cleanup = { entries: [
			{ ...entry, name: 'cache/old', deletedAt: '2026-12-21T00:00:00Z' },
			{ ...entry, name: '/Volumes/media' },
			{ ...entry, name: '../outside' },
			{ ...entry, name: 'https://example.test' },
			{ ...entry, name: 'C:\\private' },
			{ ...entry, name: 'cache/invalid-date', deletedAt: 'unknown' },
			{ ...entry, secret: 'example' }
		] };
		expect(readSyncSnapshot({ ...valid, cleanup, origin: 'secret' })).toEqual({
			...valid,
			cleanup: { entries: [entry, { ...entry, name: 'cache/old', deletedAt: '2026-12-21T00:00:00Z' }] }
		});
	});

	it('interprets status reads, queue responses, and refusals without resending a POST', async () => {
		const signal = new AbortController().signal;
		const unavailable: typeof fetch = async () => new Response(null, { status: 404 });
		expect(await requestSyncStatus('/sync', 'GET', signal, unavailable)).toBeNull();

		const blocked = { ...valid, writeBlocked: true };
		const sent: RequestInit[] = [];
		const refuse: typeof fetch = async (_input, init) => {
			if (init) sent.push(init);
			return Response.json(blocked, { status: 423 });
		};
		expect(await requestSyncStatus('/sync', 'POST', signal, refuse)).toMatchObject(blocked);
		expect(sent).toEqual([{
			method: 'POST', signal, cache: 'no-store', redirect: 'error', headers: { 'content-type': 'application/json' }
		}]);

		const lost: typeof fetch = async () => new Response(null, { status: 503 });
		await expect(requestSyncStatus('/sync', 'POST', signal, lost)).rejects.toThrow('unavailable');
	});

	it.each([
		['fetch', 'fetch', 'next', 'Git 원격에서 변경을 가져오지 못했습니다.'],
		['download', 'transfer', 'manual', '그림·영상을 받거나 무결성을 확인하지 못했습니다.'],
		['download', 'offline', 'next', '그림·영상 저장소에 연결할 수 없어'],
		['download', 'absent', 'next', '그 파일을 넣은 사람의 허브가 동기화하면 이어서 받습니다.'],
		['download', 'requests', 'manual', '대상을 확인하지 못한 요청이 있어 받지 않았습니다.'],
		['land', 'validation', 'manual', '덱 검사 또는 빌드를 통과하지 못했습니다.'],
		['land', 'recovery', 'recover', '라이브 작업 트리를 맞추는 중 멈췄습니다.'],
		['conflict', 'experiment', 'manual', '충돌을 풀 실험을 만들지 못했습니다.'],
		['upload', 'offline', 'next', '그림·영상 저장소에 연결할 수 없어 원격에 올리지 못했습니다.'],
		['upload', 'oversize', 'next', '100 MiB를 넘는 그림이나 영상이 있어 원격에 올리지 못했습니다.'],
		['upload', 'requests', 'next', '대상을 확인하지 못한 요청이 있어 원격에 올리지 않았습니다.'],
		['push', 'unknown', 'next', '올리기 결과를 확인하지 못했습니다.'],
		['push', 'ahead', 'next', '원격에 새 변경이 생겼습니다.']
	] satisfies [SyncReport['stage'], SyncReport['problem'], SyncReport['retry'], string][])(
		'%s %s has a stage-specific explanation',
		(stage, problem, retry, copy) => {
			const report = { state: 'stopped', stage, problem, retry, experiment: null } satisfies SyncReport;
			// 서버가 보낸 까닭이 경계에서 'unknown'으로 바뀌지 않아야 그 설명이 나온다.
			const received = readSyncSnapshot({ ...valid, sync: { ...ready, report } })?.sync?.report;
			expect(received).toEqual(report);
			expect(syncExplanation(received)).toContain(copy);
		}
	);
});

it('서버에서 검사가 중단되면 덱이 검사에 걸렸다고 안내하지 않는다', () => {
	const stopped = { state: 'stopped', stage: 'land', experiment: null } as const;
	expect(syncExplanation({ ...stopped, problem: 'prepare', retry: 'next' })).toBe('허브가 원격 변경 검사를 마치지 못했습니다.');
	expect(syncExplanation({ ...stopped, problem: 'validation', retry: 'manual' })).toContain('통과하지 못했습니다.');
});

it('동기화에서 최종본과 빠진 테마를 함께 알린다', () => {
	const report = {
		state: 'stopped', stage: 'land', problem: 'validation', retry: 'manual', experiment: null,
		finalTheme: { id: '2026-12-30-1234abcd', theme: 'spare' }
	};
	const message = syncExplanation(readSyncSnapshot({ ...valid, sync: { ...ready, report } })?.sync?.report);
	expect(message).toContain(report.finalTheme.id);
	expect(message).toContain(report.finalTheme.theme);
});

it.each([
	['media-format', '형식이 용도에 맞지 않습니다'],
	['media-metadata-invalid', '등록 정보와 파생본 관계']
])('매체 규칙 %s의 설명을 파일 누락과 구별한다', (rule, copy) => {
	const decks = [{ deck: 'book', title: null, slide: 3, rule, by: null }];
	const report = { state: 'stopped', stage: 'land', problem: 'validation', retry: 'manual', experiment: null, checks: { decks, more: 0 } };
	const issue = readSyncSnapshot({ ...valid, sync: { ...ready, report } })?.sync?.report?.checks?.decks[0];
	expect(issue?.slide).toBe(3);
	expect(checkReason[issue?.rule ?? 'unknown']).toContain(copy);
});

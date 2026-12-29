/** 실험을 합친 뒤 라이브와 작업 사본의 덱에 남은 버전을 읽는다. 저장소는 changes-fixture 의 것이다. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, vi } from 'vitest';
import { readDeckShape, type DeckJson } from '../../src/slices/deck-editing/index.server.ts';
import type { openChanges } from './changes-fixture.ts';
import { path } from './deck-save-fixture.ts';

/** 앞 모습의 이름에는 반영한 날이 들어간다. 시험을 도는 사이에 자정이 지나도 같은 날이게 시계를 세운다. 한국에서는 이미 12월 26일이다 */
export function standClock(): void {
	beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-25T15:30:00Z') }); });
	afterEach(() => { vi.useRealTimers(); });
}

type Changes = Awaited<ReturnType<typeof openChanges>>;
const opened = (text: string): DeckJson => {
	const read = readDeckShape(text, { id: 'book' });
	if (!read.ok) throw new Error(JSON.stringify(read.errors));
	return read.deck;
};
export const liveDeck = async ({ root }: Changes) => opened(await readFile(join(root, path), 'utf8'));
export const workDeck = async ({ work }: Changes) => opened(await readFile(join(work, path), 'utf8'));
/** 구간마다의 버전 이름. 쓰는 것에는 * 를 붙인다 */
export const names = ({ segments }: DeckJson) => Object.fromEntries(segments.flatMap(({ id, takes }) => (
	takes ? [[id, takes.map((take) => take.name + (take.use ? '*' : ''))]] : []
)));
export const parents = async ({ git }: Changes, commit = 'HEAD') =>
	(await git('rev-list', '--parents', '-n', '1', commit)).trim().split(' ').slice(1);

/** 실험을 합친 뒤 라이브와 작업 사본의 덱에 남은 버전을 읽는다. 저장소는 changes-fixture 의 것이다. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { readDeckShape, type DeckJson } from '../../src/slices/deck-editing/index.server.ts';
import type { openChanges } from './changes-fixture.ts';
import { path } from './deck-save-fixture.ts';

type Changes = Awaited<ReturnType<typeof openChanges>>;
const opened = (text: string): DeckJson => {
	const read = readDeckShape(text, { id: 'book' });
	if (!read.ok) throw new Error(JSON.stringify(read.errors));
	return read.deck;
};
export const liveDeck = async ({ root }: Changes) => opened(await readFile(join(root, path), 'utf8'));
export const workDeck = async ({ work }: Changes) => opened(await readFile(join(work, path), 'utf8'));
/** 구간마다의 버전 이름. 쓰는 것에는 * 를 붙이고, 저절로 남긴 앞 모습의 날짜는 시험을 돌린 날이라 뺀다 */
export const names = ({ segments }: DeckJson) => Object.fromEntries(segments.flatMap(({ id, takes }) => (
	takes ? [[id, takes.map((take) => take.name.replace(/^\d{1,2}\/\d{1,2} (?=반영 전)/, '') + (take.use ? '*' : ''))]] : []
)));
export const parents = async ({ git }: Changes, commit = 'HEAD') =>
	(await git('rev-list', '--parents', '-n', '1', commit)).trim().split(' ').slice(1);

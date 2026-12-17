import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// 브라우저 시험이 내용 사본에 덱을 넣는 도우미.

/** 덱 파일의 글. 캔버스는 주지 않으면 1280×720, 구간은 주지 않으면 없다 */
export const deckJson = (o: { id: string; title: string; canvas?: { w: number; h: number }; segments?: unknown[] }): string =>
	`${JSON.stringify({ v: 1, id: o.id, title: o.title, canvas: o.canvas ?? { w: 1280, h: 720 }, theme: 'default', segments: o.segments ?? [] }, null, 2)}\n`;

/** 내용 뿌리의 decks/<id>/deck.json 에 글을 쓴다 */
export async function putDeck(root: string, id: string, text: string): Promise<void> {
	await mkdir(join(root, 'decks', id), { recursive: true });
	await writeFile(join(root, 'decks', id, 'deck.json'), text);
}

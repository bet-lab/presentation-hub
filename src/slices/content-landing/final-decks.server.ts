/**
 * 최종본마다 지금 어느 덱의 것인지 정한다. 기록에 적힌 덱의 이름은 실험이나 다른 기기에서 바꾼 것을 모르고, 그 이름을 나중에 다른 덱이 쓸 수도
 * 있다. 그래서 보관한 커밋에서 그 이름을 쓰던 덱을 찾는다.
 */
import { deckIdOf, deckNames, everRenamed, nameAt, type DeckName } from './deck-names.server.ts';
import { finalFolder, type Final, type StoredFiles } from './final-store.server.ts';
import { FINAL_FILES } from './final.wire.ts';
import { decode } from './write-request.server.ts';

/** 보관할 때 덱이 쓰던 이름이다. 기록의 이름은 덱을 따라 바뀌지만 함께 보관한 덱 파일은 그대로다. */
async function keptAs({ record }: Final, files: StoredFiles): Promise<string> {
	const [bytes] = await files.read([finalFolder(record.id) + '/' + FINAL_FILES.deck]);
	try {
		const deck: unknown = JSON.parse((bytes && decode(bytes)) ?? '');
		return deck && typeof deck === 'object' && 'id' in deck && typeof deck.id === 'string' ? deck.id : record.deck.id;
	} catch {
		return record.deck.id;
	}
}

/** 최종본의 id마다 덱의 지금 이름을 준다. 그 덱이 이제 없으면 null이다. files에는 이 커밋의 최종본과 덱이 모두 있어야 한다. */
export async function decksOfFinals(place: { root: string; head: string }, files: StoredFiles, finals: readonly Final[]): Promise<Map<string, string | null>> {
	const decks = [...files.sizes.keys()].flatMap((path) => deckIdOf(path) ?? []);
	const known = new Map<string, Promise<DeckName[]>>();
	const namesOf = (id: string) => {
		const names = known.get(id) ?? deckNames(place, id);
		known.set(id, names);
		return names;
	};
	const ownerOf = async (final: Final): Promise<string | null> => {
		const { deck: { id }, commit } = final.record;
		const here = decks.includes(id);
		// 이름을 바꾼 적이 없는 덱이다. 대개 여기서 끝난다.
		if (here && !(await namesOf(id))[0].start) return id;
		const then = await keptAs(final, files);
		const is = async (deck: string) => await nameAt(place.root, await namesOf(deck), commit) === then;
		if (here && await is(id)) return id;
		if (!await everRenamed(place, then)) return null;
		for (const deck of decks) if (deck !== id && await is(deck)) return deck;
		return null;
	};
	return new Map(await Promise.all(finals.map(async (final) => [final.record.id, await ownerOf(final)] as const)));
}

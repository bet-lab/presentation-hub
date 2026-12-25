/** 보고 있는 구간과 멈춤점은 주소에 남아, 새로 고치거나 주소를 건네도 같은 자리가 열린다. */
export type Place = { deck: string; segment: string; stop: number };

export function readPlace(search: string): Place {
	const query = new URLSearchParams(search);
	const beat = query.get('beat') ?? '';
	return { deck: query.get('deck') ?? '', segment: query.get('segment') ?? '', stop: /^\d{1,6}$/.test(beat) ? Number(beat) : 0 };
}

export const placeSearch = ({ deck, segment, stop }: Place): `?${string}` =>
	`?${new URLSearchParams({ deck, ...(segment && { segment, beat: String(stop) }) })}`;

/** 목록의 작은 자리에 놓을 가벼운 그림. 찍어 둔 PNG 를 줄여 만들고 메모리에만 둔다. 사라져도 PNG 에서 곧바로 다시 만든다. */

/** 줄 수 있는 폭. 카드의 폭 192px 까지는 384, 384px 까지는 768 이면 화소가 두 배인 화면에서도 흐려지지 않는다 */
const WIDTHS = [384, 768] as const;
export type SmallWidth = (typeof WIDTHS)[number];

/** 주소에 적은 폭. 적지 않았으면 null 이고, 줄 수 없는 폭이면 'unknown' 이다 */
export function smallWidth(query: URLSearchParams): SmallWidth | null | 'unknown' {
	const given = query.getAll('width');
	if (!given.length) return null;
	return WIDTHS.find((width) => given.length === 1 && String(width) === given[0]) ?? 'unknown';
}

/** 이름은 그림의 키다. 같은 키의 PNG 는 바이트까지 같다. limit 은 메모리에 둘 바이트 수다 */
export function smallPictures(limit = 32 * 1024 * 1024) {
	const kept = new Map<string, Uint8Array>();
	let total = 0;
	const keep = (name: string, picture: Uint8Array) => {
		total += picture.byteLength - (kept.get(name)?.byteLength ?? 0);
		kept.delete(name);
		kept.set(name, picture);
		for (const [old, { byteLength }] of kept) {
			if (total <= limit || old === name) break;
			kept.delete(old);
			total -= byteLength;
		}
	};
	return async (key: string | null, width: SmallWidth, png: Uint8Array): Promise<Uint8Array> => {
		const name = key === null ? null : `${key}-${width}`;
		const known = name === null ? undefined : kept.get(name);
		const picture = known ?? await (async () => {
			const { default: sharp } = await import('sharp');
			return new Uint8Array(await sharp(png).resize({ width }).webp({ quality: 90 }).toBuffer());
		})();
		if (name !== null) keep(name, picture);
		return picture;
	};
}

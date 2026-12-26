// 명령 팔레트에서 찾는 말이 줄에 맞는 정도. 낱말마다 줄의 이름이나 그 밖의 말(id, 태그)에 들어 있으면 맞는다. 낱말의 차례는 보지 않는다.
// 부품이 본래 쓰는 셈은 글자가 흩어져 있어도 맞는 것으로 쳐서, 긴 id에서 상관없는 줄이 많이 걸린다.

const plain = (text: string): string => text.normalize('NFC').toLowerCase().trim();
/** 띄어쓰기와 이음표를 빼고 견준다. 「두단」으로 「두 단」을, 「twocolumn」으로 「two-column」을 찾는다 */
const squeezed = (text: string): string => text.replace(/[\s\-_]+/g, '');
const holds = (text: string, word: string): boolean => {
	const bare = squeezed(word);
	return bare !== '' && (text.includes(word) || squeezed(text).includes(bare));
};

/** 0이면 맞지 않는다. 클수록 앞에 선다. value는 `<묶음> <id>`이고, keywords의 첫째가 화면에 보이는 이름이다 */
export function paletteScore(value: string, search: string, keywords: readonly string[] = []): number {
	const wanted = plain(search);
	const words = wanted.split(/\s+/);
	const texts = [...keywords, value.slice(value.indexOf(' ') + 1)].map(plain);
	if (!words.every((word) => texts.some((text) => holds(text, word)))) return 0;
	const name = texts[0];
	if (name === wanted) return 1;
	if (name.startsWith(wanted)) return 0.9;
	if (!words.every((word) => holds(name, word))) return 0.4;
	return words.every((word) => name.split(/\s+/).some((part) => part.startsWith(word))) ? 0.8 : 0.6;
}

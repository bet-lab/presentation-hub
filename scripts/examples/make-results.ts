// 예제 애셋마다 실제로 쓰인 슬라이드를 찍어 애셋 화면이 싣는 그림을 만든다.
//
//   node scripts/examples/make-results.ts <허브 주소>
//
// 허브는 examples/content/ 를 내용 폴더로 연 것이어야 한다. 예제 덱이나 종이 색인 테마, 기본 장면의 모습이 바뀌면 다시 만들어 커밋한다.
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const OUT = fileURLToPath(new URL('../../static/example-results/', import.meta.url));
/** [애셋, 찍을 곳, 0부터 센 정지 자리] */
const RESULTS = [
	['asset-rule-90', '/decks/pages', 7],
	['asset-life-board', '/decks/pages', 4],
	['asset-two-rules-colors', '/themes/specimen?theme=paper-register', 4],
	['asset-pretendard', '/themes/specimen?theme=paper-register', 1]
] as const;

const hub = process.argv[2];
if (!hub) throw new Error('허브 주소를 적으세요.');

async function read(url: URL) {
	const response = await fetch(url);
	if (!response.ok) throw new Error(url.pathname + ' ' + response.status + ' ' + await response.text());
	return response;
}

for (const [asset, place, stop] of RESULTS) {
	const at = (path: string) => {
		const url = new URL(place, hub);
		url.pathname += path;
		return url;
	};
	const { generation, input } = await (await read(at('/stops'))).json();
	const picture = at('/thumbnails/' + stop);
	picture.searchParams.set('generation', generation);
	picture.searchParams.set('input', input);
	const png = Buffer.from(await (await read(picture)).arrayBuffer());
	const { size } = await sharp(png).resize(960).webp({ quality: 86 }).toFile(OUT + asset + '.webp');
	console.log(asset + ' ' + size);
}

/** 허브의 아이콘 `static/favicon.svg`에서 PNG 두 장을 만들고 발표 문서의 틀에 같은 그림을 넣는다. 허브 폴더에서 `node scripts/hub-icon.ts`로 실행한다. */
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const at = (name: string): string => fileURLToPath(new URL(`../static/${name}`, import.meta.url));

/** 원본에 있어야 할 글을 바꾼다. 원본의 꼴이 달라져 찾지 못하면 멈춘다 */
function swap(text: string, from: string, to: string): string {
	if (!text.includes(from)) throw new Error(`static/favicon.svg 에 ${from} 이 없다`);
	return text.replace(from, to);
}

const svg = await readFile(at('favicon.svg'), 'utf8');
const VIEW = 'viewBox="0 0 16 16"';
const tab = swap(svg, VIEW, `${VIEW} width="32" height="32"`);
// 홈 화면의 모서리는 기기가 깎는다. 바탕을 끝까지 채우고 무늬 둘레에 여백을 둔다
const home = swap(
	swap(svg, VIEW, 'viewBox="-2 -2 20 20" width="180" height="180"'),
	'<rect width="16" height="16" rx="3.5"',
	'<rect x="-2" y="-2" width="20" height="20"'
);

await sharp(Buffer.from(tab)).png({ compressionLevel: 9 }).toFile(at('favicon-32.png'));
await sharp(Buffer.from(home)).removeAlpha().png({ compressionLevel: 9 }).toFile(at('apple-touch-icon.png'));

// 발표 문서의 틀은 그림을 글로 품는다. 장면을 찍는 서버처럼 허브의 파일을 주지 않는 곳에서도 같은 틀을 열기 때문이다
const player = fileURLToPath(new URL('../src/apps/player/player.html', import.meta.url));
const page = await readFile(player, 'utf8');
const ICON = /<link rel="icon" href="data:[^"]*" \/>/;
if (!ICON.test(page)) throw new Error('src/apps/player/player.html 에 아이콘 줄이 없다');
await writeFile(player, page.replace(ICON, () => `<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(svg.trim())}" />`));

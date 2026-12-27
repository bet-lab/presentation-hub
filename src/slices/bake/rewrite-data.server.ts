/** 이미 구운 HTML 에서 덱의 데이터만 바꿔 적는다. 화면을 그리는 코드와 매체는 바이트 그대로 둔다. */
import { jsonForScript } from './inline-code.server.ts';

/** htmlDocument 와 phDataJson 이 적는 꼴이다. ph-data 는 data 로 시작하고 바로 뒤에 media 가 온다 */
const OPEN = '<script type="application/json" id="ph-data">{"data":';
const NEXT = ',"media":';

const QUOTE = 0x22, ESCAPE = 0x5c, LEFT = 0x7b, RIGHT = 0x7d;

/** start 에서 시작하는 JSON 객체가 끝난 다음 자리. 객체가 아니거나 닫히지 않으면 -1 이다 */
function objectEnd(html: Buffer, start: number): number {
	if (html[start] !== LEFT) return -1;
	let depth = 0;
	let quoted = false;
	for (let at = start; at < html.length; at += 1) {
		const byte = html[at];
		if (quoted) {
			if (byte === ESCAPE) at += 1;
			else if (byte === QUOTE) quoted = false;
		} else if (byte === QUOTE) quoted = true;
		else if (byte === LEFT) depth += 1;
		else if (byte === RIGHT && --depth === 0) return at + 1;
	}
	return -1;
}

/** 이 꼴로 구운 파일이 아니거나 change 가 null 을 주면 null 이다. 바꾸지 못한 파일을 바꾼 것처럼 내지 않는다 */
export function rewriteBakedData(bytes: Uint8Array, change: (data: unknown) => object | null): Buffer<ArrayBuffer> | null {
	const html = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const open = html.indexOf(OPEN);
	// 데이터와 실행 코드의 < 는 가려져 있어 이 표식은 하나뿐이다. CSS 에 같은 글이 있으면 어느 쪽이 데이터인지 정하지 않는다
	if (open < 0 || html.includes(OPEN, open + 1)) return null;
	const start = open + OPEN.length;
	const end = objectEnd(html, start);
	if (end < 0 || html.toString('latin1', end, end + NEXT.length) !== NEXT) return null;
	try {
		const data = change(JSON.parse(html.toString('utf8', start, end)));
		return data && Buffer.concat([html.subarray(0, start), Buffer.from(jsonForScript(data)), html.subarray(end)]);
	} catch {
		return null;
	}
}

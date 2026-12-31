/** start는 처음 열 때의 원본 정지 자리 번호다. end는 나누기 전 장이 맡았던 진행도 끝이다. */
export type RunOrder = { id: string; start: number; end: number; beats: number[] }[];

// 카드 주소에는 순서 외에도 세대, 입력 판, 비교값과 사본 이름이 붙는다.
const LIMIT = 10_000;
const MAX_STOPS = 20_000;
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** UUID는 16바이트 그대로, 다른 이름은 UTF-8로 담는다. 접두어로 두 꼴을 구별한다. */
function pack(id: string) {
	const hex = uuid.test(id);
	const bytes = hex ? Uint8Array.from(id.replaceAll('-', '').match(/../g) ?? [], pair => parseInt(pair, 16)) : encoder.encode(id);
	let raw = '';
	for (const byte of bytes) raw += String.fromCharCode(byte);
	return (hex ? 'u' : 's') + btoa(raw).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function unpack(value: string) {
	const bytes = Uint8Array.from(atob(value.slice(1).replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
	if (value[0] === 's') return decoder.decode(bytes);
	if (value[0] !== 'u' || bytes.length !== 16) return '';
	return Array.from(bytes, (n, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + n.toString(16).padStart(2, '0')).join('');
}

/** 주소에서 이스케이프하지 않는 글자만 쓴다. 같은 범위 끝과 멈춤점 목록은 한 번만 적는다. */
export function writeOrder(order: RunOrder) {
	const rows: string[] = [];
	const patterns = new Map<string, number>();
	let size = 0;
	let stops = 0;
	for (const { id, start, end, beats } of order) {
		const pattern = [end, ...beats].join('_');
		const index = patterns.get(pattern);
		let row = pack(id) + '.' + start.toString(36);
		if (pattern !== '1') {
			row += '.' + (index === undefined ? pattern : 'r' + index.toString(36));
			if (index === undefined) patterns.set(pattern, patterns.size);
		}
		size += row.length + (rows.length ? 1 : 0);
		stops += beats.length + 1;
		if (size > LIMIT || stops > MAX_STOPS) break;
		rows.push(row);
	}
	return { text: rows.join('*'), count: rows.length };
}

export function readOrder(text: string): RunOrder | null {
	if (!text || text.length > LIMIT) return null;
	const patterns: number[][] = [];
	const ids = new Set<string>();
	const stops = new Set<number>();
	const order: RunOrder = [];
	try {
		for (const row of text.split('*')) {
			const [key, offset, ...tail] = row.split('.');
			const id = unpack(key);
			const start = parseInt(offset, 36);
			if (!id.trim() || ids.has(id) || !Number.isSafeInteger(start) || start < 0 || start > 1_000_000) return null;
			ids.add(id);
			const pattern = tail.join('.');
			const repeated = pattern.startsWith('r');
			const points = repeated ? patterns[parseInt(pattern.slice(1), 36)] : (pattern || '1').split('_').map(Number);
			if (!points || stops.size + points.length > MAX_STOPS) return null;
			if (!repeated && pattern) patterns.push(points);
			const [end, ...beats] = points;
			if (!(end >= 0 && end <= 1) || beats.some((at, i) => !(at > (beats[i - 1] ?? 0) && at <= end))) return null;
			for (let i = start; i <= start + beats.length; i++) {
				if (stops.has(i)) return null;
				stops.add(i);
			}
			order.push({ id, start, end, beats });
		}
	} catch { return null; }
	return writeOrder(order).text === text ? order : null;
}

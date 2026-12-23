/** 주입받은 파일과 변경 요청의 바이트만 읽는다. 파일 이름을 보정하거나 디스크를 다시 읽지 않는다. */
import { issue, REASONS_PATH } from './file.values.ts';
import { ItemId } from './item.values.ts';

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** 한 파일의 경계. 여기서 id를 꺼낸 뒤 파일 안의 id도 같은지 확인한다. */
export function itemPath(id: string): string | null {
	return ItemId.parse(id)?.path() ?? null;
}

/** 항목 파일의 이름은 입력 경로 전체와 비교한다. */
export function isItemFile(path: string): boolean {
	const id = path.slice('library/items/'.length, -'.json'.length);
	return itemPath(id) === path;
}

/** 문자열 밖의 콜론은 각 객체 필드마다 하나씩 있다. JSON.parse가 합친 중복 열쇠를 구별한다. */
function fieldCount(text: string): number {
	let fields = 0;
	let quoted = false;
	for (let i = 0; i < text.length; i++) {
		if (quoted && text[i] === '\\') i++;
		else if (text[i] === '"') quoted = !quoted;
		else if (!quoted && text[i] === ':') fields++;
	}
	return fields;
}

/** 잘못된 UTF-8, 중복 키와 잘못된 문법은 저장 전에 원문 단위로 거절한다. */
export function decodeFile(file: string, bytes: Uint8Array) {
	try {
		const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
		let fields = 0;
		const value: JsonValue = JSON.parse(text, (_key, entry: unknown) => {
			if (entry !== null && typeof entry === 'object' && !Array.isArray(entry)) fields += Object.keys(entry).length;
			return entry;
		});
		if (fields !== fieldCount(text)) {
			return { ok: false as const, issues: [issue(file, '', 'duplicate-key', 'JSON에 같은 키를 두 번 적었다.')] };
		}
		return { ok: true as const, value };
	} catch {
		return { ok: false as const, issues: [issue(file, '', 'json', 'UTF-8로 적은 JSON을 읽지 못했다.')] };
	}
}

/** 모든 입력 파일 이름을 대조한다. 같은 경로가 여럿이면 먼저 온 파일로 대체하지 않는다. */
export function referenceInputs(files: readonly { path: string; bytes: Uint8Array }[]) {
	const seen = new Set<string>();
	const issues = [];
	const items: { file: string; raw: unknown }[] = [];
	let reasons: unknown = { v: 1, like: [], dislike: [] };
	for (const { path, bytes } of files) {
		if (seen.has(path)) {
			issues.push(issue(path, '', 'duplicate-file', '같은 경로가 두 번 들어왔다.'));
			continue;
		}
		seen.add(path);
		if (/^library\/items\/\.(?:DS_Store|gitkeep)$/.test(path)) continue;
		if (path !== REASONS_PATH && !isItemFile(path)) {
			issues.push(issue(path, '', 'item-file', '항목 경로는 library/items/<종류>-<이름>.json이어야 한다.'));
			continue;
		}
		const input = decodeFile(path, bytes);
		if (!input.ok) issues.push(...input.issues);
		else if (path === REASONS_PATH) reasons = input.value;
		else items.push({ file: path, raw: input.value });
	}
	return { items, reasons, issues };
}

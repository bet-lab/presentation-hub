// 경계. 플레이어 문서의 부트 값(JSON) { mode: 'embed' | 'present' | 'capture'; fontTimeoutMs?: number } 를 읽는다.
import { Boot, BootRejected, CaptureMode, EmbedMode, PresentMode, type PlayerMode } from './boot.model.ts';
import { FieldName, FontTimeout } from './deck.values.ts';
import { InvalidValue } from './scene-input.values.ts';

/** 부트 값의 꼴 */
export type BootJson = { mode: 'embed' | 'present' | 'capture'; fontTimeoutMs?: number };

const MODES: Readonly<Record<BootJson['mode'], () => PlayerMode>> = {
	embed: () => new EmbedMode(),
	present: () => new PresentMode(),
	capture: () => new CaptureMode()
};

const isModeName = (raw: unknown): raw is BootJson['mode'] => typeof raw === 'string' && Object.hasOwn(MODES, raw);

const KEYS = new Set(['mode', 'fontTimeoutMs']);

const parseJson = (text: string): { value: unknown } | null => {
	try {
		return { value: JSON.parse(text) };
	} catch {
		return null;
	}
};

/**
 * 부트 값의 글. 없으면(null) embed 와 글꼴 한도 15초다.
 * 꼴이 틀리면 틀린 칸을 모두 담아 거절한다. 모르는 열쇠도 틀린 칸이다(잘못 적은 이름이 기본값 뒤로 숨지 않게).
 */
export function readBoot(text: string | null): Boot | BootRejected {
	if (text === null) return new Boot(new EmbedMode(), FontTimeout.standard());
	const parsed = parseJson(text);
	if (parsed === null) return new BootRejected([FieldName.of('json')]);
	const raw = parsed.value;
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return new BootRejected([FieldName.of('boot')]);

	const wrong: FieldName[] = [];
	for (const key of Object.keys(raw)) if (!KEYS.has(key)) wrong.push(FieldName.of(key));
	const modeName = 'mode' in raw ? raw.mode : undefined;
	const mode = isModeName(modeName) ? MODES[modeName] : undefined;
	if (mode === undefined) wrong.push(FieldName.of('mode'));
	const timeout = 'fontTimeoutMs' in raw ? FontTimeout.parse(raw.fontTimeoutMs) : FontTimeout.standard();
	if (timeout instanceof InvalidValue) wrong.push(FieldName.of('fontTimeoutMs'));

	if (mode === undefined || timeout instanceof InvalidValue || wrong.length > 0) return new BootRejected(wrong);
	return new Boot(mode(), timeout);
}

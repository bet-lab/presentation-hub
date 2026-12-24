/** 장면 청크가 선언한 칸과 파일 값을 대조해 그리기에 쓸 복사본을 만든다. */
import { THEME_COLOR_NAMES } from '@presentation-hub/scene-kit/core';

const record = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/** 기존 장면의 단독 load 는 장면이 미리보기 생략을 직접 처리한다. 새 칸을 쓰는 장면만 변환한다. */
function needsMapping(field: unknown): boolean {
	return record(field) && (field.kind === 'variant' || field.kind === 'beat' || (field.kind === 'list' && needsMapping(field.item)));
}

/**
 * 구간에서는 판을 옮긴 뒤 도착을 포함한 실제 자리, 단독 load 에서는 장면의 기본 멈춤점을 쓴다.
 * 덱 검사 전에 알 수 없는 옛 판의 변환 결과와 단독 미리보기도 선택한 갈래의 선언으로 검사한다.
 * 실패하면 틀린 칸의 경로를 돌려주고 그릴 값은 내지 않는다.
 */
export function drawProps(
	scene: unknown, props: Readonly<Record<string, unknown>>, stops?: () => readonly number[]
): { props: Readonly<Record<string, unknown>> } | { error: string } {
	if (!record(scene) || !record(scene.props) || !Object.values(scene.props).some(needsMapping)) return { props };
	const progress: readonly unknown[] = stops?.() ?? [0, ...(Array.isArray(scene.beats) ? scene.beats : [])];
	const errors: string[] = [];
	/** 판별 열쇠는 그대로 남기고, 다른 갈래의 열쇠가 섞이는 것을 막는다. */
	function group(fields: Record<string, unknown>, raw: Record<string, unknown>, path: string, tag?: string): Record<string, unknown> {
		const out = { ...raw };
		for (const name of Object.keys(raw)) {
			if (name !== tag && !Object.hasOwn(fields, name)) errors.push(`${path}.${name} 은 선언하지 않은 칸이다`);
		}
		for (const [name, field] of Object.entries(fields)) {
			if (!Object.hasOwn(raw, name)) errors.push(`${path}.${name} 이 없다`);
			else out[name] = visit(field, raw[name], `${path}.${name}`);
		}
		return out;
	}
	/** 선언된 번호만 바꾼다. 같은 수가 다른 칸에 있어도 건드리지 않는다. */
	function visit(field: unknown, raw: unknown, path: string): unknown {
		if (record(field)) {
			switch (field.kind) {
				case 'beat': {
					const at = typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw < progress.length ? progress[raw] : undefined;
					if (typeof at === 'number' && Number.isFinite(at) && at >= 0 && at <= 1) return at;
					errors.push(`${path} 은 0~${progress.length - 1} 사이의 정지 자리 번호여야 한다`);
					return;
				}
				case 'list':
					if (Array.isArray(raw)) return raw.map((item, i) => visit(field.item, item, `${path}[${i}]`));
					break;
				case 'variant': {
					const { tag, cases } = field;
					if (!record(raw) || typeof tag !== 'string' || !record(cases)) break;
					const key = Object.hasOwn(raw, tag) ? raw[tag] : undefined;
					const fields = typeof key === 'string' && Object.hasOwn(cases, key) ? cases[key] : undefined;
					if (record(fields)) return group(fields, raw, path, tag);
					errors.push(`${path}.${tag} 의 판별값이 없거나 선언과 맞지 않는다`);
					return;
				}
				case 'number':
					if (typeof raw === 'number' && Number.isFinite(raw) &&
						(typeof field.min !== 'number' || raw >= field.min) && (typeof field.max !== 'number' || raw <= field.max)) return raw;
					break;
				case 'media':
					if (typeof raw === 'string' && /^media:[0-9a-f]{64}$/.test(raw)) return raw;
					break;
				case 'color':
					if (THEME_COLOR_NAMES.some((name) => raw === name)) return raw;
					break;
				case 'select':
					if (Array.isArray(field.options) && field.options.includes(raw)) return raw;
					break;
				case 'text':
					if (typeof raw === 'string') return raw;
					break;
				case 'boolean':
					if (typeof raw === 'boolean') return raw;
			}
		}
		errors.push(`${path} 의 값이 칸 선언과 맞지 않는다`);
	}
	const mapped = group(scene.props, props, 'props');
	return errors.length ? { error: errors.join('; ') } : { props: mapped };
}

// 덱 전체 글자(type)에서 고른 값 하나를 바꾼다. 테마의 값과 같아진 것은 적지 않고 지운다.
import type { DeckTypeJson, FontChoiceJson } from './format.wire.ts';
import { nearestWeight, type ThemeFamily, type ThemeFonts } from './theme-fonts.client.ts';

export type TypeRole = 'title' | 'body';
/** null은 그 값을 지운다 */
type FontPatch = { font?: string | null; weight?: number | null };

const MIN = 70;
const MAX = 150;
const STEP = 5;

/** 한 칸 크거나 작은 배율. 더 갈 수 없으면 null이다 */
export function scaleStep(scale: number, direction: 1 | -1): number | null {
	const now = Math.round(scale * 100);
	if (direction > 0 ? now >= MAX : now <= MIN) return null;
	const next = direction > 0 ? Math.floor(now / STEP) * STEP + STEP : Math.ceil(now / STEP) * STEP - STEP;
	return Math.min(MAX, Math.max(MIN, next)) / 100;
}

function patchFont(choice: FontChoiceJson | undefined, patch: FontPatch): FontChoiceJson | undefined {
	const font = patch.font === undefined ? choice?.font : patch.font;
	const weight = patch.weight === undefined ? choice?.weight : patch.weight;
	const next: FontChoiceJson = { ...(font && { font }), ...(weight && { weight }) };
	return Object.keys(next).length ? next : undefined;
}

/** 바꾼 값만 얹은 덱 전체 글자. 남은 값이 없으면 null이다 */
export function patchType(type: DeckTypeJson | undefined, patch: { scale?: number } & { [K in TypeRole]?: FontPatch }): DeckTypeJson | null {
	const scale = patch.scale ?? type?.scale;
	const title = patch.title ? patchFont(type?.title, patch.title) : type?.title;
	const body = patch.body ? patchFont(type?.body, patch.body) : type?.body;
	const next: DeckTypeJson = { ...(scale !== undefined && scale !== 1 && { scale }), ...(title && { title }), ...(body && { body }) };
	return Object.keys(next).length ? next : null;
}

const familyOf = ({ families }: ThemeFonts, name: string | null): ThemeFamily | null => families.find((family) => family.name === name) ?? null;

/**
 * 덱에 적은 글꼴이 이 테마에서 가리키는 것. 화면은 value를 고른 것으로 보이고(null은 테마 글꼴) family의 굵기를 고르게 한다.
 * 역할이 테마가 싣지 않는 글꼴이면 family가 없고, 테마에 없는 가족은 걸리지 않으므로 family가 그 역할의 글꼴이다
 */
export function roleFont(fonts: ThemeFonts, role: TypeRole, font: string | undefined): { value: string | null; family: ThemeFamily | null; missing: boolean } {
	const own = familyOf(fonts, role === 'title' ? fonts.heading : fonts.body);
	if (font === undefined) return { value: null, family: own, missing: false };
	const roles = new Map([['heading', fonts.heading], ['sans', fonts.body], ['mono', fonts.mono]]);
	const family = familyOf(fonts, roles.has(font) ? roles.get(font) ?? null : font);
	if (family) return { value: family.name, family, missing: false };
	return roles.has(font) ? { value: font, family: null, missing: false } : { value: font, family: own, missing: true };
}

/** 글꼴을 고를 때 얹을 값. 적어 둔 굵기가 그 글꼴에 없으면 가장 가까운 굵기로 함께 바꾼다. null은 테마 글꼴이다 */
export function pickFont(fonts: ThemeFonts, role: TypeRole, choice: FontChoiceJson | undefined, font: string | null): FontPatch {
	const { family } = roleFont(fonts, role, font ?? undefined);
	return { font, ...(choice?.weight !== undefined && family && { weight: nearestWeight(family, choice.weight) }) };
}

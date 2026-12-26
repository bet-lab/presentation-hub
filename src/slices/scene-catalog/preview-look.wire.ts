// 경계. 고를 테마의 이름을 테마 목록(/api/themes)에서 읽는다.
import * as v from 'valibot';
import { DEFAULT_THEME, type ThemeTable } from './preview-look.values.ts';

const listing = v.object({ themes: v.array(v.object({ id: v.string(), name: v.string() })) });

/** 이 세대에 실린 테마만 고를 수 있다. 허브의 기본 테마는 「기본」이라 적는다. 목록을 읽지 못했으면 id 가 이름이고, 이름이 겹치면 id 를 함께 적는다 */
export function themeChoices(themes: ThemeTable, raw: unknown): { id: string; name: string }[] {
	const read = v.safeParse(listing, raw);
	const names = new Map(read.success ? read.output.themes.map(({ id, name }) => [id, name.trim()]) : []);
	const choices = Object.keys(themes).map((id) => ({ id, name: id === DEFAULT_THEME ? '기본' : names.get(id) || id }));
	return choices
		.map(({ id, name }) => ({ id, name: choices.some((other) => other.id !== id && other.name === name) ? `${name} (${id})` : name }))
		.sort((a, b) => Number(b.id === DEFAULT_THEME) - Number(a.id === DEFAULT_THEME));
}

/** 최종본 화면에 적는 말이다. 날짜는 보는 기기의 시간대로 적는다. */
import type { FinalRow } from './final.wire.ts';

const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('ko-KR', options);
const day = format({ month: 'long', day: 'numeric' });
const dated = format({ year: 'numeric', month: 'long', day: 'numeric' });
const clock = format({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** 「12월 28일 14:12」. 올해가 아니면 해도 적는다 */
export function madeText(made: string, now: number): string {
	const at = new Date(made);
	return (at.getFullYear() === new Date(now).getFullYear() ? day : dated).format(at) + ' ' + clock.format(at);
}

/** 이름 칸에 미리 적어 두는 오늘 날짜. 같은 이름의 최종본이 있으면 차례를 붙인다 */
export function todayName(now: number, names: readonly string[]): string {
	const today = day.format(now);
	let name = today;
	for (let n = 2; names.includes(name); n++) name = `${today} (${n})`;
	return name;
}

export const lengthText = ({ slides, stops }: Pick<FinalRow, 'slides' | 'stops'>): string => `슬라이드 ${slides}장 · 화면 ${stops}개`;

/** 내려받을 파일의 크기. 1MB 보다 작으면 KB 로 적는다 */
export const sizeText = (bytes: number): string =>
	bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1_000))}KB` : `${(bytes / 1_000_000).toFixed(1)}MB`;

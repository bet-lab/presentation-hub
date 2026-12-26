import { expect, it } from 'vitest';
import { copiedDeckId, copiedTitle, newDeckId } from './deck-id.client.ts';

const today = new Date(2026, 0, 5, 23, 30);
const none = () => false;
const among = (...ids: string[]) => (id: string) => ids.includes(id);

it.each([
	['Quarterly Review', 'quarterly-review'],
	['  Rule 110: a computer?  ', 'rule-110-a-computer'],
	["What's new — Café résumé", 'whats-new-cafe-resume'],
	['2026', '2026'],
	// 낱말 가운데서 끊지 않고, 한 낱말이 길면 거기서 끊는다
	['A very long title that goes on to incomprehensibility in a way', 'a-very-long-title-that-goes-on-to'],
	['x'.repeat(60), 'x'.repeat(48)]
])('영문 제목 %j 에서 %s 를 짓는다', (title, id) => {
	expect(newDeckId(title, today, none)).toBe(id);
});

it.each(['세포 자동자', 'KGBC 발표 자료', '!?', '元胞自動機'])('영문만으로 적지 않은 제목 %j 은 그날의 날짜로 짓는다', (title) => {
	expect(newDeckId(title, today, none)).toBe('deck-2026-01-05');
});

it('제목을 적기 전에는 비워 둔다', () => {
	expect(newDeckId('  ', today, none)).toBe('');
});

it('이미 있는 이름에는 2부터 붙인다', () => {
	expect(newDeckId('Review', today, among('review'))).toBe('review-2');
	expect(newDeckId('발표', today, among('deck-2026-01-05', 'deck-2026-01-05-2'))).toBe('deck-2026-01-05-3');
	expect(copiedDeckId('review', none)).toBe('review-copy');
	expect(copiedDeckId('review', among('review-copy'))).toBe('review-copy-2');
});

it('복제본의 제목에는 「사본」을 붙이고, 사본의 사본이거나 같은 제목이 있으면 번호를 올린다', () => {
	expect(copiedTitle('봄 발표', none)).toBe('봄 발표 사본');
	expect(copiedTitle('봄 발표', among('봄 발표 사본', '봄 발표 사본 2'))).toBe('봄 발표 사본 3');
	expect(copiedTitle('봄 발표 사본', none)).toBe('봄 발표 사본 2');
	expect(copiedTitle('봄 발표 사본 9', among('봄 발표 사본 10'))).toBe('봄 발표 사본 11');
	expect(copiedTitle('사본', none)).toBe('사본 사본');
});

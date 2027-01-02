import type { DeckJson, SegmentJson } from './format.wire.ts';

export type SectionEdit =
	| { kind: 'groupSection'; id: string; name: string; ids: string[] }
	| { kind: 'renameSection'; id: string; name: string }
	| { kind: 'ungroupSection'; id: string };

export type SectionBlock = { id: string; name: string; ids: string[]; first: number };

/** 떨어진 같은 구역은 이름과 소속을 공유하되 목록에서는 각각 머리줄을 둔다. */
export function sectionBlocks({ sections, segments }: DeckJson) {
	const names = new Map(sections?.map((item) => [item.id, item.name]));
	const blocks = new Map<string, SectionBlock>();
	let block: SectionBlock | undefined;
	for (const [index, { id, section }] of segments.entries()) {
		const name = section && names.get(section);
		if (!section || !name) block = undefined;
		else {
			if (block?.id !== section) block = { id: section, name, ids: [], first: index };
			block.ids.push(id);
			blocks.set(id, block);
		}
	}
	return blocks;
}

export function consecutive({ segments }: DeckJson, ids: readonly string[]) {
	const chosen = new Set(ids);
	const first = segments.findIndex(({ id }) => chosen.has(id));
	return first >= 0 && chosen.size === ids.length && first + ids.length <= segments.length &&
		segments.slice(first, first + ids.length).every(({ id }) => chosen.has(id));
}

function assigned(row: SegmentJson, section: string | undefined): SegmentJson {
	if (row.section === section) return row;
	const next = { ...row, section };
	if (!section) delete next.section;
	return next;
}

/** 이번에 마지막 장이 빠진 구역만 걷는다. 처음부터 비어 있던 구역과 모르는 id는 보존한다. */
export function tidySections(before: DeckJson, next: DeckJson): DeckJson {
	if (!before.sections || !next.sections) return next;
	const was = new Set(before.segments.map((row) => row.section));
	const now = new Set(next.segments.map((row) => row.section));
	const sections = next.sections.filter(({ id }) => !was.has(id) || now.has(id));
	if (sections.length === next.sections.length) return next;
	const result: DeckJson = { ...next, sections };
	if (!sections.length) delete result.sections;
	return result;
}

export function editSection(deck: DeckJson, op: SectionEdit): DeckJson | null {
	const { id } = op;
	const sections = deck.sections ?? [];
	const found = sections.some((item) => item.id === id);
	if (op.kind === 'ungroupSection') {
		if (!found) return null;
		return { ...deck, segments: deck.segments.map((row) => row.section === id ? assigned(row, undefined) : row) };
	}
	if (typeof op.name !== 'string' || typeof id !== 'string') return null;
	const name = op.name.trim();
	if (!name || !id.trim()) return null;
	if (op.kind === 'renameSection') {
		return found ? { ...deck, sections: sections.map((item) => item.id === id ? { id, name } : item) } : null;
	}
	if (!Array.isArray(op.ids) || found || deck.segments.some((row) => row.section === id) || !consecutive(deck, op.ids)) return null;
	const chosen = new Set(op.ids);
	return { ...deck, sections: [...sections, { id, name }], segments: deck.segments.map((row) => chosen.has(row.id) ? assigned(row, id) : row) };
}

/** index는 옮기는 장을 뺀 뒤의 자리다. 구역 전체나 소속이 섞인 선택은 각 장의 소속을 가지고 간다. */
export function membershipAt(deck: DeckJson, ids: readonly string[], index: number, side?: 'before' | 'after') {
	const chosen = new Set(ids);
	const moving = deck.segments.filter(({ id }) => chosen.has(id));
	const rest = deck.segments.filter(({ id }) => !chosen.has(id));
	const left = rest[index - 1]?.section;
	const names = new Map(deck.sections?.map(({ id, name }) => [id, name]));
	const source = moving[0]?.section;
	const right = rest[index]?.section;
	const target = side === 'before' || (!side && source && source === right) ? right : left;
	const section = target && names.has(target) ? target : undefined;
	const keep = moving.some((row) => row.section !== source) ||
		(source !== undefined && (!names.has(source) || ((!side || moving.length > 1) && !rest.some((row) => row.section === source)))) ||
		(!side && moving.length > 0 && moving.every((row, offset) => deck.segments[index + offset] === row));
	const targets = keep ? moving.map((row) => row.section) : [section];
	const labels = new Set(targets.map((id) => id && names.has(id) ? '「' + names.get(id) + '」 구역' : '구역 없음'));
	return { section, keep, text: names.size ? [...labels].join(' · ') : '' };
}

export function restoredSection(before: DeckJson, next: DeckJson, past: DeckJson, id: string) {
	if (before.segments.some((row) => row.id === id)) return next;
	const section = next.segments.find((row) => row.id === id)?.section;
	const name = past.sections?.find((item) => item.id === section);
	return name && !next.sections?.some((item) => item.id === section) ? { ...next, sections: [...next.sections ?? [], name] } : next;
}

type Placement = { kind: 'insert'; index: number; id: string } | { kind: 'move'; index: number; ids: string[] };

export function placedSections(before: DeckJson, next: DeckJson, op: Placement & { side?: 'before' | 'after' }): DeckJson {
	if (!before.sections) return next;
	const { keep, section } = membershipAt(before, op.kind === 'move' ? op.ids : [], op.index, op.side);
	if (keep) return next;
	const count = op.kind === 'move' ? op.ids.length : 1;
	return { ...next, segments: next.segments.map((row, i) => i >= op.index && i < op.index + count ? assigned(row, section) : row) };
}

/** 복사본은 놓을 자리에 상관없이 받는 덱에 정의된 원래 구역만 잇는다. */
export function slideSection(deck: DeckJson, slide: { id: string; deck: { id: string }; section?: string }) {
	return copiedSections(deck, [slide.deck.id === deck.id ? deck.segments.find((row) => row.id === slide.id) ?? slide : slide]);
}

export function copiedSections(deck: DeckJson, rows: readonly { section?: string }[]) {
	const labels = new Set(rows.map(({ section }) => {
		const match = deck.sections?.find(({ id }) => id === section);
		return match ? '「' + match.name + '」 구역' : '구역 없음';
	}));
	return [...labels].join(' · ');
}

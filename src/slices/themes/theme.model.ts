import type { DeckId, ItemId, RuleText, SetId, ThemeId } from './theme.values.ts';

export class Take {
	declare private readonly nominal: void;
	constructor(readonly from: RuleText, readonly ours: RuleText, readonly why: RuleText) {}
}

export class Change {
	declare private readonly nominal: void;
	constructor(readonly from: RuleText, readonly ours: RuleText, readonly why: RuleText) {}
}

export class Drop {
	declare private readonly nominal: void;
	constructor(readonly from: RuleText, readonly why: RuleText) {}
}

export type Decision = Take | Change | Drop;

/** 여러 조각에서 같은 항목을 받을 수 있다. 쓰인 곳에서 항목별로 모은다. */
export class HandmadeOrigin {
	declare private readonly nominal: void;
	constructor(readonly sources: readonly ItemId[], readonly reinterpret: readonly Decision[]) {}
}

export class AbsorbedOrigin {
	declare private readonly nominal: void;
	constructor(
		readonly set: SetId, readonly sources: readonly [ItemId, ...ItemId[]],
		readonly reinterpret: readonly [Decision, ...Decision[]]
	) {}
}

type Origin = HandmadeOrigin | AbsorbedOrigin;

export class CandidateTheme {
	declare private readonly nominal: void;
	constructor(readonly id: ThemeId, readonly origin: Origin) {}
}

export class AdoptedTheme {
	declare private readonly nominal: void;
	constructor(readonly id: ThemeId, readonly origin: Origin) {}
}

export class RetiredTheme {
	declare private readonly nominal: void;
	constructor(readonly id: ThemeId, readonly origin: Origin) {}
}

export type Theme = CandidateTheme | AdoptedTheme | RetiredTheme;

export class Direct {
	declare private readonly nominal: void;
}

export class Via {
	declare private readonly nominal: void;
	constructor(readonly item: ItemId) {}
}

export type Usage = {
	item: ItemId;
	themes: { id: ThemeId; paths: (Direct | Via)[] }[];
	decks: DeckId[];
};

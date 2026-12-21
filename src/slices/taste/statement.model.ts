import type { Sentence } from './statement.values.ts';

export class Said {
	declare private readonly nominal: void;
}

export class Guess {
	declare private readonly nominal: void;
}

export type Basis = Said | Guess;

/** 열린 진술은 판정에서 짐작한 것뿐이다. */
export class OpenStatement {
	declare private readonly nominal: void;
	constructor(readonly basis: Guess, readonly sentence: Sentence) {}
}

export class ConfirmedStatement {
	declare private readonly nominal: void;
	constructor(readonly basis: Basis, readonly sentence: Sentence) {}
}

export class RejectedStatement {
	declare private readonly nominal: void;
	constructor(readonly basis: Basis, readonly sentence: Sentence) {}
}

export type TasteStatement = OpenStatement | ConfirmedStatement | RejectedStatement;

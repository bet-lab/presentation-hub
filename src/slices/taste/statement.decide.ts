import {
	ConfirmedStatement, Guess, OpenStatement, RejectedStatement, Said, type Basis, type TasteStatement
} from './statement.model.ts';
import type { Sentence } from './statement.values.ts';

export function initialStatement(basis: Basis, sentence: Sentence): TasteStatement {
	if (basis instanceof Guess) return new OpenStatement(basis, sentence);
	if (basis instanceof Said) return new ConfirmedStatement(basis, sentence);
	const unreachable: never = basis;
	return unreachable;
}

/** 고쳐 쓴 문장은 사람이 확인했다. 처음에 어떻게 알게 된 취향인지는 바꾸지 않는다. */
export function confirmStatement(current: TasteStatement, sentence = current.sentence): ConfirmedStatement {
	return new ConfirmedStatement(current.basis, sentence);
}

export function rejectStatement(current: TasteStatement): RejectedStatement {
	return new RejectedStatement(current.basis, current.sentence);
}

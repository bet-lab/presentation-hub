/** 전송 순서와 관계없이 확인한 묶음까지만 비우는 규칙이다. */
import { Editing, SaveBatch, SaveConflict, SavedDeck, Sent, type SaveState } from './save-state.model.ts';
import type { SaveText } from './save-state.values.ts';

/** 순서와 횟수를 지키고 결과 덱은 마지막 것만 남긴다. 버전을 번갈아 본 것은 몇 번이든 바꾸기 한 번이다. */
function join(first: SaveBatch, last: SaveBatch | null) {
	if (!last) return first;
	const looking = first.steps.at(-1)?.name === 'useTake' && last.steps[0].name === 'useTake';
	return new SaveBatch([...first.steps, ...last.steps.slice(looking ? 1 : 0)], last.body);
}

/** 보낼 차이까지 되돌렸으면 원래 파일의 공백·키 순서도 건드리지 않는다. */
function edits(base: SavedDeck, draft: SaveBatch, origin = base): SavedDeck | Editing {
	return draft.body.text === base.body.text ? base : new Editing(base, draft, origin);
}

/** 충돌 중에는 계속 편집해도 선택을 생략하지 않는다. */
export function appendEdit(current: SaveState, next: SaveBatch): SaveState {
	if (current instanceof SavedDeck) return edits(current, next);
	if (current instanceof Editing) return edits(current.base, join(current.draft, next), current.origin);
	if (current instanceof Sent) {
		return new Sent(current.base, current.batch, current.later ? join(current.later, next) : next, current.origin);
	}
	if (current instanceof SaveConflict) return new SaveConflict(current.remote, join(current.draft, next), current.base);
	const exhaustive: never = current;
	return exhaustive;
}

/** 저장됐다고 확인한 묶음 뒤에만 새 기준을 적용한다. */
export function accepted(sent: Sent, saved: SavedDeck): SavedDeck | Editing {
	return sent.later ? edits(saved, sent.later) : saved;
}

/** 파일 또는 장면 변경을 확인했다. 저장되지 않은 내용이 있으면 두 선택을 모두 열어 둔다. */
export function changedOutside(current: SaveState, remote: SavedDeck): SavedDeck | SaveConflict {
	if (current instanceof SavedDeck) return remote;
	if (current instanceof Sent) return new SaveConflict(remote, join(current.batch, current.later), current.origin);
	if (current instanceof Editing) return new SaveConflict(remote, current.draft, current.origin);
	if (current instanceof SaveConflict) return new SaveConflict(remote, current.draft, current.base);
	const exhaustive: never = current;
	return exhaustive;
}

/** 바깥 판 위에 내 편집을 얹은 본문을 이어서 저장한다. 바깥 판에 내 편집이 이미 다 들어 있으면 저장할 것이 없다. */
export function joined({ remote, draft }: SaveConflict, body: SaveText): SavedDeck | Editing {
	return edits(remote, new SaveBatch(draft.steps, body));
}

/** 응답이 유실됐을 수 있어 실제 원문을 먼저 대조한다. 같은 태그의 알림은 이력도 편집도 지우지 않는다. */
export function reconcile(current: SaveState, remote: SavedDeck, original: SaveText): SaveState {
	if (current instanceof Sent && current.batch.body.text === original.text) return accepted(current, remote);
	if (current instanceof SaveConflict) return changedOutside(current, remote);
	const base = current instanceof SavedDeck ? current : current.base;
	return base.tag.text === remote.tag.text ? current : changedOutside(current, remote);
}

/** 거절되거나 재확인한 출발 판에 쓴 흔적이 없다. 뒤의 입력이 있으면 마지막 결과만 다시 보낸다. */
export function rejected(sent: Sent) {
	return sent.later ? edits(sent.base, join(sent.batch, sent.later), sent.origin) : new Editing(sent.base, sent.batch, sent.origin);
}

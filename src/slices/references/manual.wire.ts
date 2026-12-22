/** v1의 측정값에는 사람이 직접 정한 값도 있다. 재측정 결과에 이 값만 옮긴 뒤 항목 전체를 다시 검사한다. */

/** 검증된 측정값에서 배열과 잎 값을 제외한다. */
function fields(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 색과 글자 사다리는 역할별 순번으로, 차트 계열은 원래 순번으로 맞춘다. */
function role(value: unknown) {
	return fields(value) ? value.role : undefined;
}

/** 같은 역할이 여러 번 등장하면 각 칸을 한 번씩만 짝짓는다. */
function carryList(before: readonly unknown[], next: readonly unknown[]) {
	const result = [...next];
	const slots = new Map<unknown, number[]>();
	for (let index = next.length - 1; index >= 0; index--) {
		const name = role(next[index]);
		const indices = slots.get(name) ?? [];
		indices.push(index);
		slots.set(name, indices);
	}
	for (const entry of before) {
		const index = slots.get(role(entry))?.pop();
		const kept = carryManual(entry, index === undefined ? undefined : next[index], 'row');
		if (index !== undefined) result[index] = kept;
		else if (kept !== undefined) result.push(kept);
	}
	return result;
}

/** 계열은 순번 자체가 의미다. 새 목록이 짧으면 마지막 수동 색의 자리까지 필요한 앞선 색만 남긴다. */
function carrySeries(before: readonly unknown[], next: readonly unknown[]) {
	const result = [...next];
	for (const [i, entry] of before.entries()) {
		if (!fields(entry) || entry.source !== 'manual') continue;
		while (result.length < i) result.push(before[result.length]);
		result[i] = entry;
	}
	return result;
}

/**
 * 두 원문을 바꾸지 않는다. 새로 관찰되지 않은 자동값은 버린다. 수동값의 짝인 필수 칸(예를 들어
 * 축의 색과 두께)이 함께 사라졌으면 해당 묶음만 보존한다. 반환값은 항목 스키마로 검사해야 한다.
 */
export function carryManual(before: unknown, next: unknown, group = 'measurements'): unknown {
	if (Array.isArray(before)) {
		const carry = group === 'bars' || group === 'lines' ? carrySeries : carryList;
		const entries = carry(before, Array.isArray(next) ? next : []);
		return entries.length ? entries : next;
	}
	if (!fields(before)) return next;
	if (before.source === 'manual') return before;
	if ('source' in before) return next;
	const result = fields(next) ? { ...next } : {};
	for (const [key, value] of Object.entries(before)) {
		const kept = carryManual(value, result[key], key);
		if (kept !== undefined) result[key] = kept;
	}
	if (next !== undefined) return result;
	if (!Object.keys(result).length) return undefined;
	// layout과 chart의 각 하위 묶음은 독립적으로 생략할 수 있다.
	return group === 'measurements' || group === 'layout' || group === 'chart' ? result : before;
}

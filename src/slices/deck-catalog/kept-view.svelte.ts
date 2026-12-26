/**
 * 다른 화면에 다녀와도 남는 보기 상태. 정본은 여전히 주소다. 주소에 적힌 것이 없으면 고른 꼴과 떠나기 전의 필터·차례를 보이고 곧 그
 * 주소에 적는다. 목록을 보면서 사이드바의 「덱」을 누르면 필터와 차례는 비고 꼴은 남는다.
 */
import { onMount, untrack } from 'svelte';
import { afterNavigate } from '$app/navigation';
import { navigating } from '$app/state';
import { preferredForm, rememberForm } from './list-form.client.ts';
import { recallView, rememberView, type LeftView } from './list-memory.client.ts';
import { FORM_VIEW, ListForm, QUERY_VIEW, SORT_VIEW } from './list-view.values.ts';
import type { DeckView } from './list.wire.ts';

const NAMES = [FORM_VIEW, QUERY_VIEW, SORT_VIEW];

/** 부품을 지을 때 부른다. form 은 페이지를 받을 때 쿠키에 있던 꼴이다 */
export function keepView(address: DeckView, listUrl: string, form: string | undefined): DeckView {
	const blank = NAMES.every((name) => address.get(name) === null);
	let held = $state.raw<LeftView>({ ...(blank ? recallView(listUrl) : {}), [FORM_VIEW]: preferredForm(form).search });

	const get = (name: string) => address.get(name) ?? held[name] ?? null;
	const leave = () => rememberView(listUrl, { [QUERY_VIEW]: get(QUERY_VIEW), [SORT_VIEW]: get(SORT_VIEW) });
	onMount(leave);
	afterNavigate(leave);

	// 진행 중인 이동 위에서 주소를 바꾸면 그 이동이 버려진다. 끝난 뒤에 하나씩 적는다.
	$effect(() => {
		if (navigating.complete !== null) return;
		const missing = NAMES.find((name) => held[name] && address.get(name) === null);
		if (missing) void address.set(missing, held[missing], { shallow: true });
		else if (held[QUERY_VIEW] || held[SORT_VIEW]) held = { [FORM_VIEW]: held[FORM_VIEW] };
	});

	return {
		get,
		set(name, value, options) {
			// 효과 안에서 불러도 그 효과가 지금 상태를 구독하지 않는다. 구독하면 바꿀 때마다 자기를 다시 깨운다.
			return untrack(() => {
				held = { ...held, [name]: name === FORM_VIEW ? value : null };
				if (name === FORM_VIEW) rememberForm(ListForm.of(value));
				return address.set(name, value, options);
			});
		}
	};
}

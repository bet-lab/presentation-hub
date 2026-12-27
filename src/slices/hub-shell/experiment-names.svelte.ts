import { SvelteMap } from 'svelte/reactivity';

// 이름은 주소와 브랜치에 그대로 쓰고 표시 이름만 이 브라우저에 남긴다.
const labels = new SvelteMap<string, string>();
const key = (name: string) => 'hub:experiment-label:' + name;

export function rememberLabel(name: string, label: string) {
	const text = label.trim();
	labels.set(name, text);
	try {
		if (text) localStorage.setItem(key(name), text);
		else localStorage.removeItem(key(name));
	} catch { /* 저장소가 닫혀 있어도 같은 탭에서는 쓴다. */ }
}

export function loadLabel(name: string) {
	try { labels.set(name, localStorage.getItem(key(name)) ?? ''); }
	catch { /* 주소로 표시한다. */ }
}

export function displayName(name: string) {
	const label = labels.get(name);
	return label ? label + ' (' + name + ')' : name;
}

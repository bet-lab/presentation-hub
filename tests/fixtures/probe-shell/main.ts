// 탐침 셸의 진입 모듈. 굽기가 이 모듈 하나를 진입으로 묶는다.
// 구운 파일의 데이터(ph-data)와 매체 표(ph-media)를 읽어, 구운 장면을 그 데이터로 그린다.
// 넣는 글 가리기를 보는 두 값: JS 상수 PROBE_JS_TEXT 를 글로 그리고, probe.css 의 .probe-css::after 규칙을 둔다.
import { mount } from 'svelte';
import { readBakedPayload } from '#lib/engine/baked-media.ts';
import ProbeApp from './ProbeApp.svelte';
import { PROBE_JS_TEXT } from './probe-strings.ts';
import './probe.css';

const { data, media } = readBakedPayload(document);
mount(ProbeApp, { target: document.body, props: { data, media, jsText: PROBE_JS_TEXT } });

// 세대의 장면 청크를 불러오는 단 하나의 계산한 import
export const loadScene = (url: string) => import(/* @vite-ignore */ url);

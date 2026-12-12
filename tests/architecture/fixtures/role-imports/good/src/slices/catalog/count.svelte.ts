import { tick } from 'svelte';
import { fetchList } from './list.client.ts';

export const count = () => [tick, fetchList];

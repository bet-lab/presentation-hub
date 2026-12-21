import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import ts from 'typescript';

const repository = new URL('../../../', import.meta.url).href;
registerHooks({
	load(url, context, nextLoad) {
		if (!url.startsWith(repository) || !url.endsWith('.ts') || url.includes('/node_modules/')) return nextLoad(url, context);
		const { outputText } = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
			compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true }
		});
		return { format: 'module', source: outputText, shortCircuit: true };
	}
});

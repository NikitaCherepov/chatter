import assert from 'node:assert/strict';
import fs from 'node:fs';import vm from 'node:vm';import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),ts=require('typescript');
const source=fs.readFileSync(new URL('../../backend-api/src/services/ai.ts',import.meta.url),'utf8');
const tree=ts.createSourceFile('ai.ts',source,ts.ScriptTarget.Latest,true);
for(const name of ['buildExecutePcCommandTool','buildExecuteSshCommandTool']){
 const node=tree.statements.find((node:any)=>ts.isVariableStatement(node)&&node.declarationList.declarations.some((decl:any)=>decl.name.getText(tree)===name));
 assert(node);
 const compiled=ts.transpileModule(node.getText(tree)+';globalThis.definition='+name+'();',{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText;
 const context:any={};vm.runInNewContext(compiled,context);
 const params=context.definition.function.parameters;
 assert(params.required.includes('description'));
 assert.equal(params.properties.description.type,'string');
 assert.equal(params.properties.description.maxLength,400);
}
console.log('PASS: Windows and SSH command tool schemas require a concise intent description');

// GUI settings: the Currency dropdown with a typed choice, and the Authentication page under GUI.
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { makeDom } from './domstub.mjs';

const code = await readFile(new URL('../wwwroot/app.js', import.meta.url), 'utf8');
const schema = JSON.parse(await readFile(new URL('./schema.fixture.json', import.meta.url), 'utf8')).filter(n => n.key === 'Gui');
const fail = (m) => { console.error('gui settings check FAILED: ' + m); process.exit(1); };
const { sandbox } = makeDom({ bodies: (url) => url.includes('/api/schema') ? [] : { ok: true } });
vm.createContext(sandbox);
vm.runInContext(code, sandbox, { filename: 'app.js' });
sandbox.schema = schema;
const run = (js) => vm.runInContext(js, sandbox);

run('var cur = schema[0].properties.find(p => p.key === "Currency")');
run('var known = { Currency: "€" }, k = customChoice(cur, known)');
if (run('k.children[0].value') !== '€') fail('the saved currency is not selected');
run('k.children[0].value = "£"; k.children[0].onchange()');
if (run('known.Currency') !== '£') fail('a pick is not saved');

run('var typed = { Currency: "Fr" }, t = customChoice(cur, typed)');
if (run('t.children[0].value') !== '__other' || run('t.children[1].value') !== 'Fr') fail('an unlisted currency is not kept');
run('t.children[1].value = "Bs"; t.children[1].oninput()');
if (run('typed.Currency') !== 'Bs') fail('a typed currency is not saved');

const pages = schema[0].properties.filter(p => p.page === 'Authentication').map(p => p.key);
if (!pages.includes('AuthType') || !pages.includes('Oidc')) fail('Authentication settings are not on their own page');
console.log('gui settings: ok');
process.exit(0);

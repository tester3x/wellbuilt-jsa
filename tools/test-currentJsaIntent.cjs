const {test}=require('node:test');
const assert=require('node:assert/strict');
const {patch}=require('../plugins/withCurrentJsaIntent');
const activity='class MainActivity : ReactActivity() {\n  override fun onCreate(savedInstanceState: Bundle?) {}\n}';
test('Android retains new JSA launch before forwarding to React even when no JS listener exists',()=>{
 assert.ok(require('../app.json').expo.plugins.includes('./plugins/withCurrentJsaIntent'));
 const generated=patch(activity);
 assert.equal(patch(generated),generated);
 assert.match(generated,/override fun onNewIntent.*[\s\S]*ACTION_VIEW.*scheme == "jsaapp"/);
 assert.match(generated,/setIntent\(intent\)\s*}\s*super\.onNewIntent\(intent\)/);
 assert.equal(generated.split('super.onNewIntent').length,2);
});
test('native template changes cannot silently omit or duplicate intent handling',()=>{
 assert.throws(()=>patch(''),/MainActivity/);
 assert.throws(()=>patch(activity+'  override fun onNewIntent(other: Intent) {}'),/MainActivity/);
});

// Run from repo root with Node 22.13+ using node --test tests/session-guard.test.cjs
// Exercise the guard callbacks without mounting React or contacting Supabase.
const { stripTypeScriptTypes } = require('node:module')
const { readFileSync } = require('node:fs')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const guard = readFileSync('components/auth-guard.tsx','utf8')
const login = readFileSync('app/login/page.tsx','utf8')
const body = guard.slice(guard.indexOf('const PUBLIC_ROUTES'), guard.indexOf('  // NEVER show children'))
const setup = stripTypeScriptTypes(body + '\n return checkSession\n}').replace('export function','function')
const session = { user: { id: 'a' } }
const approved = {auth_id:'a',status:'approved',role:'client'}
function mount(profile, path='/', result={data:{session}}) {
  const ctx = { profile, out:[], routes:[], states:[], tasks:[] }
  const auth = {
    getSession: async()=>result,
    signOut: async options=>{ctx.out.push(options);return {error:null}},
    onAuthStateChange: cb=>{ctx.emit=cb;return {data:{subscription:{unsubscribe(){}}}}}
  }
  const noop=()=>{}
  const listeners={addEventListener:noop,removeEventListener:noop,location:{search:''}}
  const mocks={
    useState(value){const i=ctx.states.push(value)-1;return [value,v=>{ctx.states[i]=v}]},
    useRouter:()=>({replace:r=>ctx.routes.push(r)}), usePathname:()=>path,
    useRef:current=>({current}),useCallback:f=>f,useEffect:f=>{ctx.cleanup=f()},
    window:listeners,document:listeners,setTimeout:f=>ctx.tasks.push(f),
    supabase:{auth}, getCurrentUser:async()=>ctx.profile
  }
  ctx.check=Function(...Object.keys(mocks),setup+'\nreturn AuthGuard({})')(...Object.values(mocks))
  return ctx
}
const tick=()=>new Promise(r=>setImmediate(r))
test('profile read failure keeps session, blocks UI, retry succeeds',async()=>{
  const c=mount(null); await tick()
  assert.deepEqual(c.out,[]);assert.deepEqual(c.routes,[]);assert.deepEqual(c.states,[null,true])
  c.profile=approved;await c.check();assert.deepEqual(c.states,['/',false])
})
test('session read error does not send user to login',async()=>{
  const c=mount(null,'/',{data:{session:null},error:Error('offline')});await tick()
  assert.deepEqual(c.routes,[]);assert.deepEqual(c.states,[null,true]);assert.deepEqual(c.out,[])
})
test('genuinely missing session redirects',async()=>{
  const c=mount(null,'/classes',{data:{session:null}});await tick()
  assert.deepEqual(c.routes,['/login?next=%2Fclasses'])
})
for(const status of ['pending','rejected']) test(status+' stays blocked',async()=>{
  const c=mount({...approved,status});await tick()
  assert.deepEqual(c.out,[{scope:'local'}]);assert.ok(!c.states[0])
})
test('mismatched profile cannot grant access or revoke another account',async()=>{
  const c=mount({...approved,auth_id:'b'});await tick()
  assert.deepEqual(c.out,[]);assert.deepEqual(c.states,[null,true])
})
test('refresh cannot bypass an unresolved profile',async()=>{
  const c=mount(null);await tick();c.emit('TOKEN_REFRESHED',session)
  assert.ok(!c.states[0]);c.tasks.forEach(f=>f());await tick()
  assert.deepEqual(c.states,[null,true]);assert.deepEqual(c.out,[])
})
test('late approved response cannot undo sign-out',async()=>{
  let resolve
  const c=mount(new Promise(r=>resolve=r));await tick()
  c.emit('SIGNED_OUT',null);resolve(approved);await tick()
  assert.ok(!c.states[0]);assert.deepEqual(c.routes,['/login'])
})
test('admin route still requires admin role',async()=>{
  const c=mount(approved,'/admin');const a=mount({...approved,role:'admin'},'/admin');await tick()
  assert.deepEqual(c.routes,['/']);assert.ok(!c.states[0]);assert.equal(a.states[0],'/admin')
})
for(const handler of ['handleLogin','handleBiometricLogin']) test(handler+' separates service error from bad credentials',()=>{
  const block=login.split('const '+handler+' =')[1].split('} catch (err: unknown) {')[1].split('} finally')[0]
  const message=Function('err','setError','setMode',stripTypeScriptTypes(block))
  let output
  const run=msg=>{message(Error(msg),v=>output=v,v=>output=v);return output}
  assert.match(run('User profile not found'),/connection/)
  assert.match(run('Wrong phone number or password.'),/password/i)
  assert.equal(run('PENDING'),'pending')
  assert.match(run('REJECTED'),/not approved/)
})

const {test}=require('node:test')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {stripTypeScriptTypes}=require('node:module')
const src=readFileSync('lib/biometric.ts','utf8').replace(/^import .*$/gm,'').replace(/^export /gm,'')
function device(flag, native=true, fail=false){
  const writes=[]
  const storage=new Map([['align_bio_native',flag],['align_passkey',JSON.stringify({email:'b@example.invalid',credential_id:'web'})]])
  const localStorage={getItem:k=>storage.get(k),removeItem:k=>storage.delete(k)}
  const plugin={async setCredentials(v){if(fail)throw Error('unavailable');writes.push(v)}}
  const window={Capacitor:{isNativePlatform:()=>native,Plugins:{NativeBiometric:plugin}}}
  const sync=Function('window','localStorage',stripTypeScriptTypes(src)+'\nreturn updateStoredBiometricPassword')(window,localStorage)
  return {writes,sync}
}
const enrolled=JSON.stringify({email:'a@example.invalid'})
for(const [label,flag,account,native,fail] of [
  ['second account',enrolled,'b@example.invalid',true,false],
  ['missing account',enrolled,undefined,true,false],
  ['damaged native marker','{','b@example.invalid',true,false],
  ['no native enrollment',null,'b@example.invalid',true,false],
  ['web only',enrolled,'a@example.invalid',false,false],
  ['storage unavailable',enrolled,'a@example.invalid',true,true]
]) test(label+' does not overwrite credentials',async()=>{
  const d=device(flag,native,fail)
  await d.sync(account,'fixture')
  assert.deepEqual(d.writes,[])
})
test('matching user preserves the enrolled username and namespace',async()=>{
  const d=device(enrolled)
  await d.sync('A@example.invalid','fixture')
  assert.deepEqual(d.writes,[{username:'a@example.invalid',password:'fixture',server:'alignwithenjy.app'}])
})

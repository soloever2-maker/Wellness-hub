const esbuild=require("esbuild")
const puppeteer=require("puppeteer-core")
const assert=require('node:assert/strict')
const http=require('node:http')
async function test(){
 const built=await esbuild.build({stdin:{contents:`
 import {createRoot} from 'react-dom/client'
 import {MemberLocale,useMemberLanguage} from './components/member-locale'
 import Notifications from './app/notifications/page'
 import Reviews from './app/reviews/page'
 import Explore from './app/explore/page'
 import Retreats from './app/retreats/page'
 function Screen(){
 const {toggle}=useMemberLanguage()
 return <><button id="lang" onClick={toggle}>Switch</button>{location.pathname==='/notifications'?<Notifications/>:location.pathname==='/reviews'?<Reviews/>:location.pathname==='/retreats'?<Retreats/>:<Explore/>}</>
 }
 createRoot(document.getElementById('app')).render(<MemberLocale><Screen/></MemberLocale>)
 `,resolveDir:process.cwd(),loader:'tsx'},jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},bundle:true,write:false,plugins:[{name:'fixtures',setup(build){
 build.onResolve({filter:/^(next\/(navigation|link|image)|@\/lib\/(auth|supabase)|@\/components\/(bottom-nav|top-bar))$/},args=>({path:args.path,namespace:'fake'}))
 build.onLoad({filter:/.*/,namespace:'fake'},args=>({loader:'tsx',resolveDir:process.cwd(),contents:`
 export const usePathname=()=>location.pathname,useRouter=()=>({push(){}}),getCurrentUser=async()=>({id:'member',role:'client'}),TopBar=()=>null,BottomNav=()=>null
 export default function Link({children}){return <span>{children}</span>}
 const data=[{id:'a',title:'Test',date:'2030-10-05',type:'booking',message:'Test',created_at:new Date().toISOString(),class_type:'Yoga',rating:5,comment:'Great'},{id:'b',type:'booking',date:'2030-11-01',created_at:new Date().toISOString(),class_type:'Pilates',rating:3,comment:'Good'}]
 const query={select:()=>query,eq:()=>query,gte:()=>query,order:()=>query,limit:()=>query,then:fn=>fn({data})}
 export const supabase={from:()=>query,rpc:()=>query}
 `}))
 }}]})
 const server=http.createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/app.js'?'text/javascript':'text/html;charset=utf-8');res.end(req.url==='/app.js'?built.outputFiles[0].contents:'<div id="app"></div><script src="/app.js"></script>')})
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 let browser
 try{
 browser=await puppeteer.launch({executablePath:process.env.CHROME_BIN,headless:true,args:['--no-sandbox']})
 const p=await browser.newPage(),errors=[]
 p.on('pageerror',e=>{errors.push(e.message);console.log(e.message)})
 p.setDefaultTimeout(5000)
 const go=path=>p.goto('http://127.0.0.1:'+server.address().port+path)
 await go('/notifications')
 await p.evaluate(()=>localStorage.setItem('notifs_unread','2'))
 await p.evaluate(()=>localStorage.removeItem('enjy.member.member.read'))
 await p.reload()
 await p.waitForSelector('.member-action')
 await p.click('.member-action')
 await p.waitForFunction(()=>localStorage.getItem('notifs_unread')==='0')
 await p.click('#lang')
 await p.waitForSelector('html[dir=rtl]')
 await go('/reviews')
 await p.waitForSelector('.member-select')
 await p.select('.member-select','Yoga')
 await p.waitForFunction(()=>document.body.innerText.includes('Great')&&!document.body.innerText.includes('Good'))
 await go('/retreats')
 await p.waitForSelector('.member-action')
 await p.click('.member-action')
 await p.reload()
 await p.waitForSelector('.member-action[aria-pressed=true]')
 await go('/explore?tab=private')
 await p.waitForSelector('input[type=date]')
 await p.select('select','Power Yoga')
 await p.type('textarea','not stored')
 await p.evaluate(()=>{const el=document.querySelector('input[type=date]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'2030-11-02');el.dispatchEvent(new Event('input',{bubbles:true}))})
 await p.waitForSelector('button:not([disabled])')
 await p.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent.includes('حفظ المسودة')&&!b.disabled))
 await p.evaluate(()=>[...document.querySelectorAll('button')].find(b=>b.textContent.includes('حفظ المسودة')).click())
 const item=await p.evaluate(()=>JSON.parse(localStorage.getItem('enjy.member.member.private')))
 assert.equal(item.classType,'Power Yoga')
 assert.equal('notes' in item,false)
 assert.deepEqual(errors,[])
 console.log('PASS member inbox, RTL, review filter, bookmarks and private draft')
 }finally{if(browser)await browser.close();server.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1})

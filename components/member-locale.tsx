'use client'
import {createContext,useContext,useEffect,useState,type ReactNode} from 'react'
import {usePathname} from 'next/navigation'

const Language=createContext({ar:false,toggle:()=>{}})
export function useMemberLanguage(){
 const {ar,toggle}=useContext(Language)
 return {ar,toggle,l:(en:string,arabic:string)=>ar?arabic:en}
}
export function MemberLocale({children}:{children:ReactNode}){
 const path=usePathname()
 const [arabic,set]=useState(false)
 const ar=arabic && ['/', '/profile','/explore','/schedule','/notifications','/bookings','/class','/reviews','/reviews/write','/retreats','/my-package'].includes(path)
 useEffect(()=>{try{set(localStorage.getItem('enjy.language')==='ar')}catch{}},[])
 useEffect(()=>{
   document.documentElement.dir=ar?'rtl':'ltr'
   document.documentElement.lang=ar?'ar':'en'
 },[ar])
 function toggle(){
  set(!arabic)
  try{localStorage.setItem('enjy.language',arabic?'en':'ar')}catch{}
 }
 return <Language.Provider value={{ar,toggle}}>{children}</Language.Provider>
}
export function memberKey(user:string,field:string){return 'enjy.member.'+user+'.'+field}
export function readLocal<T,>(key:string, fallback:T):T{
 try{return JSON.parse(localStorage.getItem(key)||'null')??fallback}catch{return fallback}
}
export function writeLocal(key:string,value:unknown){
 try{localStorage.setItem(key,JSON.stringify(value));return true}catch{return false}
}

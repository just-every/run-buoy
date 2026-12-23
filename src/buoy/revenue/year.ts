import {Problem,insist} from '../core'
import {nextDay} from './change'
import type {ConfirmedContract} from './types'

type Dates=Pick<ConfirmedContract,'contractStart'|'contractEnd'>
type Paper=Dates&{source?:{reference:string}}
/** Why the year of typed terms looks wrong. */
export interface YearQuestion {why:string;/** First day of recorded terms that may hold the wrong year instead. */recorded?:string}

const DAY=86400000,YEAR=365.25,FAR=10
const between=(from:string,to:string)=>Math.round((Date.parse(to)-Date.parse(from))/DAY)
const about=(a:string,b:string)=>Math.abs(between(a,b))<=1
const shifted=(day:string,by:number)=>{const [year,month,rest]=day.split('-').map(Number);return new Date(Date.UTC(year+by,month-1,rest)).toISOString().slice(0,10)}
/** How many whole years the first day lies after the second one, give or take a day. 0 when it is no whole number. */
const wholeYears=(day:string,from:string)=>{const by=Math.round(between(from,day)/YEAR);return by&&about(shifted(from,by),day)?by:0}
const apart=(by:number)=>`${Math.abs(by)===1?'exactly one year':`exactly ${Math.abs(by)} years`} ${by>0?'later':'earlier'}`

/**
 * Whether typed terms look like the right paper with the wrong year. A wrong year never overlaps the terms it
 * belongs to, so it would stand beside them as a second term. Nothing is guessed: whoever types answers once.
 * Terms that follow on or lead up to recorded ones are ordinary, and so are terms that correct recorded ones.
 */
export function yearQuestion(standing:readonly Paper[],renewalDate:string,contract:ConfirmedContract,today:string):YearQuestion|null{
 const {contractStart:start,contractEnd:end,corrects,source}=contract,others=standing.filter(t=>t.contractStart!==corrects)
 const run=`These terms run ${start} through ${end}.`
 const twin=others.find(t=>t.source?.reference===source.reference&&wholeYears(start,t.contractStart)&&wholeYears(start,t.contractStart)===wholeYears(end,t.contractEnd))
 if(twin)return {why:`${run} That is ${apart(wholeYears(start,twin.contractStart))} than the terms recorded from ${twin.contractStart} through ${twin.contractEnd}, and both name the same source.`,recorded:twin.contractStart}
 const joined=others.some(t=>about(nextDay(t.contractEnd),start)||about(nextDay(end),t.contractStart)),off=joined?0:wholeYears(end,renewalDate)
 if(off)return {why:`${run} Their last day is ${apart(off)} than the renewal date of this account, ${renewalDate}.`}
 const before=others.filter(t=>t.contractEnd<start).sort((a,b)=>a.contractEnd.localeCompare(b.contractEnd)).at(-1)
 const gap=before&&!joined?between(nextDay(before.contractEnd),start):0,skipped=Math.round(gap/YEAR)
 if(before&&skipped&&Math.abs(gap-skipped*YEAR)<=31)return {why:`${run} That leaves ${skipped===1?'a whole year':`${skipped} whole years`} without terms after the recorded ones, which end on ${before.contractEnd}.`,recorded:before.contractStart}
 const far=[start,end].find(day=>[today,renewalDate].every(near=>Math.abs(between(near,day))>=FAR*YEAR-1))
 return far?{why:`${run} ${far} is ${FAR} or more years away from today and from the renewal date of this account, ${renewalDate}.`}:null
}
/** Refuses until somebody has looked at the paper. */
export class UnsureYear extends Problem {
 constructor(public question:YearQuestion){
  const {why,recorded}=question
  super(400,`${why} Is the year right? Nothing was saved. Check the signed paper, then enter the right dates`
   +(recorded?`, or say that these terms correct the ones from ${recorded} if those have the wrong year`:'')+', or confirm that the year is right.')
 }
}
/** The question that a confirmation answered, or null when there was none to ask. */
export function confirmedYear(confirmed:unknown,...typed:Parameters<typeof yearQuestion>){
 insist(confirmed===undefined||typeof confirmed==='boolean','datesConfirmed is true or left out.')
 const question=yearQuestion(...typed)
 if(question&&confirmed!==true)throw new UnsureYear(question)
 return question&&`Buoy asked about the year, and whoever sent these terms confirmed it. ${question.why}`
}

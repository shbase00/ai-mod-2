export type RaidAction = 'Like'|'Retweet'|'Comment';

const X_STATUS_RE=/https?:\/\/(?:www\.)?(?:x\.com|twitter\.com)\/([A-Za-z0-9_]{1,15})\/status\/(\d+)/i;

export interface RaidDefaults {
  actions:RaidAction[];
  durationHours:number;
  totalPoints:number;
}

export interface ParsedRaidRequest extends RaidDefaults {
  tweetUrl:string;
  pageHandle:string;
  rewardRoleName:string;
}

export const DEFAULT_RAID: RaidDefaults={actions:['Like','Comment'],durationHours:24,totalPoints:3};

export function extractTweetUrl(content:string):string|null{
  return content.match(X_STATUS_RE)?.[0]??null;
}

export function pageHandleFromTweetUrl(url:string):string|null{
  return url.match(X_STATUS_RE)?.[1]??null;
}

export function looksLikeRaidCreationRequest(content:string):boolean{
  if(!extractTweetUrl(content))return false;
  return /\b(?:need|want|wanna|create|make|start|launch|open|setup|set up|run|do)\b.{0,70}\b(?:raid|raids|engage|engagement|tweet\s*(?:quest|task))\b/i.test(content)
    || /\b(?:raid|raids|engage|engagement|tweet\s*(?:quest|task))\b.{0,70}\b(?:for|this|post|tweet)\b/i.test(content)
    || /(?:عايز|عاوزه|عاوز|محتاج|محتاجه|اعمل|اعملي|افتح|شغل|نزل|جهز).{0,60}(?:رايد|رايدز|انجيج|إنجيج|مهمة|مهمه)/u.test(content)
    || /(?:رايد|رايدز|انجيج|إنجيج|مهمة|مهمه).{0,60}(?:البوست|التويت|التويته|ده|دا|دي)/u.test(content);
}

export function raidActionsFromText(content:string):RaidAction[]{
  const text=content.toLowerCase();
  const all=/\b(?:all|all three|3 actions|three actions)\b/i.test(content)||/(?:التلاته|التلاتة|الثلاثه|الثلاثة|كلهم|التلات مهام|الثلاث مهام)/u.test(content);
  if(all)return ['Like','Retweet','Comment'];
  const onlyLike=/\b(?:like only|only like)\b/i.test(content)||/(?:لايك بس|بس لايك)/u.test(content);
  const onlyRt=/\b(?:(?:retweet|repost|rt) only|only (?:retweet|repost|rt))\b/i.test(content)||/(?:ريتويت بس|ريبوست بس|بس ريتويت|بس ريبوست)/u.test(content);
  const onlyComment=/\b(?:comment only|only comment)\b/i.test(content)||/(?:كومنت بس|تعليق بس|بس كومنت|بس تعليق)/u.test(content);
  if(onlyLike)return ['Like'];if(onlyRt)return ['Retweet'];if(onlyComment)return ['Comment'];
  const actions:RaidAction[]=[];
  if(/\blike\b/i.test(text)||/لايك/u.test(content))actions.push('Like');
  if(/\b(?:retweet|repost|rt)\b/i.test(text)||/(?:ريتويت|ريبوست)/u.test(content))actions.push('Retweet');
  if(/\b(?:comment|reply)\b/i.test(text)||/(?:كومنت|تعليق|رد)/u.test(content))actions.push('Comment');
  return actions.length?actions:DEFAULT_RAID.actions.slice();
}

export function raidDurationHoursFromText(content:string):number{
  const m=content.match(/\b(\d{1,3})\s*(?:h|hr|hrs|hour|hours)\b/i)??content.match(/(\d{1,3})\s*(?:ساعة|ساعه|ساعات)/u);
  if(!m)return DEFAULT_RAID.durationHours;
  const n=Number(m[1]);return Number.isFinite(n)?Math.max(1,Math.min(168,Math.floor(n))):DEFAULT_RAID.durationHours;
}

export function raidPointsFromText(content:string):number{
  const m=content.match(/\b(?:points?|pts?)\s*[:=]?\s*(\d{1,3})\b/i)
    ??content.match(/\b(\d{1,3})\s*(?:points?|pts?)\b/i)
    ??content.match(/(?:نقط|نقطة|نقاط)\s*[:=]?\s*(\d{1,3})/u)
    ??content.match(/(\d{1,3})\s*(?:نقط|نقطة|نقاط)/u);
  if(!m)return DEFAULT_RAID.totalPoints;
  const n=Number(m[1]);return Number.isFinite(n)?Math.max(0,Math.min(999,Math.floor(n))):DEFAULT_RAID.totalPoints;
}

export function roleNameFromHandle(handle:string):string{
  const spaced=handle.replace(/^@/,'').replace(/[_-]+/g,' ').trim();
  if(!spaced)return 'Raid Reward';
  return spaced.split(/\s+/).map(part=>part.length<=2?part.toUpperCase():part[0]!.toUpperCase()+part.slice(1)).join(' ').slice(0,100);
}

export function explicitRaidRoleName(content:string):string|null{
  const patterns=[
    /\b(?:role\s*name|reward\s*role|assign\s*role)\s*[:=-]\s*["“']?([^\n"”']{2,80})/i,
    /(?:اسم\s*(?:الرول|الرولز|الرتبة)|رول\s*باسم)\s*[:=-]?\s*["“']?([^\n"”']{2,80})/u,
  ];
  for(const p of patterns){const m=content.match(p);if(m?.[1])return m[1].trim().replace(/\s+https?:\/\/.*$/i,'').slice(0,100);}
  return null;
}

export function parseRaidRequest(content:string):ParsedRaidRequest|null{
  const tweetUrl=extractTweetUrl(content);if(!tweetUrl)return null;
  const pageHandle=pageHandleFromTweetUrl(tweetUrl);if(!pageHandle)return null;
  return {tweetUrl,pageHandle,rewardRoleName:explicitRaidRoleName(content)??roleNameFromHandle(pageHandle),actions:raidActionsFromText(content),durationHours:raidDurationHoursFromText(content),totalPoints:raidPointsFromText(content)};
}

export function formatRaidType(actions:RaidAction[]):string{return actions.join(' + ');}

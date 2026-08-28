import type { ChannelKind } from '../types.js';

export type ReactiveMode='none'|'explicit_only'|'assistant'|'social';
export interface ChannelWritePolicy{reactiveMode:ReactiveMode;proactive:boolean;reason:string}

const NEVER_WRITE_NAME=/\b(?:mod(?:eration)?[-_ ]?logs?|logs?|audit|transcript|ticket(?:s)?|verify|verification|captcha|rules?|welcome|start[-_ ]?here|about|faq|info|announcements?|news|updates?|changelog|patch[-_ ]?notes|pick[-_ ]?roles?|roles?|self[-_ ]?roles?|admin|staff|team[-_ ]?(?:only|chat|ops)|ops|bot[-_ ]?logs?)\b/i;
const OPERATIONS_ONLY_NAME=/\b(?:winners?|winner[-_ ]?announcements?|success(?:ful)?|results?|raids?|engage(?:ment)?|partnerships?|collabs?|calls?|alpha(?:-calls?)?|events?)\b/i;
const ASSISTANT_HELP_NAME=/\b(?:help|support|questions?|qna|ask[-_ ]?(?:whale|shaky|bot)|bot[-_ ]?help|general[-_ ]?help)\b/i;
const SOCIAL_NAME=/\b(?:general|chat|lounge|main|community|public|hangout|talk|discussion|offtopic|off-topic|alpha|daily[-_ ]?chat|gm|coffee)\b/i;

export function writePolicyForChannel(input:{name?:string|null;topic?:string|null;configuredKinds?:ChannelKind[]}):ChannelWritePolicy{
  const name=String(input.name??'').toLowerCase();
  const topic=String(input.topic??'').toLowerCase();
  const kinds=new Set(input.configuredKinds??[]);

  if(kinds.has('AI_WRITE')) return {reactiveMode:'social',proactive:true,reason:'configured AI_WRITE channel'};
  if(kinds.has('GENERAL')) return {reactiveMode:'social',proactive:false,reason:'configured GENERAL channel'};
  if(kinds.has('ANNOUNCEMENT')) return {reactiveMode:'explicit_only',proactive:false,reason:'configured ANNOUNCEMENT channel'};
  if(kinds.has('ENGAGEMENT')) return {reactiveMode:'explicit_only',proactive:false,reason:'configured ENGAGEMENT channel'};
  if(kinds.has('SUCCESS')) return {reactiveMode:'explicit_only',proactive:false,reason:'configured SUCCESS channel'};
  if(kinds.has('TEAM_HELP')) return {reactiveMode:'explicit_only',proactive:false,reason:'configured TEAM_HELP channel'};

  if(NEVER_WRITE_NAME.test(name)||NEVER_WRITE_NAME.test(topic)) return {reactiveMode:'none',proactive:false,reason:'read-only or operational channel by name'};
  if(OPERATIONS_ONLY_NAME.test(name)||OPERATIONS_ONLY_NAME.test(topic)) return {reactiveMode:'explicit_only',proactive:false,reason:'operational channel by name'};
  if(ASSISTANT_HELP_NAME.test(name)||ASSISTANT_HELP_NAME.test(topic)) return {reactiveMode:'assistant',proactive:false,reason:'help/assistant channel by name'};
  if(SOCIAL_NAME.test(name)||SOCIAL_NAME.test(topic)) return {reactiveMode:'assistant',proactive:false,reason:'social/general channel by name'};

  return {reactiveMode:'explicit_only',proactive:false,reason:'unclassified channel; stay conservative'};
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeText, similarity, looksSpammy, isMeaningfulMessage } from '../src/core/text.js';
import { calculateActivityScore } from '../src/core/activity.js';
import { hasTrustedRole, canBootstrap } from '../src/core/permissions.js';
import { looksLikeLowValueAcknowledgement, looksLikeQuestion, looksLikeGreeting, looksLikeStandaloneRoomGreeting, mentionsName } from '../src/core/conversationSignals.js';
import { asksForMessageSource, shouldAttachSourceMessage, discordMessageUrl, stripDiscordJumpLinks } from '../src/core/discordLinks.js';
import { entityKeyFromName, deriveValidity } from '../src/core/entities.js';
import { botPublishedReferenceKind } from '../src/core/messageText.js';
import { isBotCapabilityQuestion, capabilityFallback, capabilityProfileForQuestion } from '../src/core/capabilities.js';
import { TrustedTeamService } from '../src/services/trustedTeamService.js';


test('text similarity matches paraphrased factual questions',()=>{
  assert.ok(similarity('what is the mint supply?', 'mint supply is 5555')>0.4);
  assert.equal(normalizeText('  Hello, WORLD!! '),'hello world');
});

test('activity score rewards meaningful contribution and penalizes spam',()=>{
  const good=calculateActivityScore({messages:20,replies:10,reactionsReceived:10,reactionsGiven:5,meaningfulMessages:15,spamLikeMessages:0,helpfulInteractions:5,inviteJoins:2});
  const spam=calculateActivityScore({messages:80,replies:0,reactionsReceived:0,reactionsGiven:0,meaningfulMessages:0,spamLikeMessages:50,helpfulInteractions:0,inviteJoins:0});
  assert.ok(good>spam);
});

test('trusted role boundary is explicit',()=>{
  assert.equal(hasTrustedRole(['member','team'],['team']),true);
  assert.equal(hasTrustedRole(['member'],['team']),false);
  assert.equal(canBootstrap('owner','owner'),true);
  assert.equal(canBootstrap('boot','owner','boot'),true);
});

test('message heuristics distinguish useful content from basic chatter',()=>{
  assert.equal(isMeaningfulMessage('gm'),false);
  assert.equal(isMeaningfulMessage('Mint has moved to Friday at 8 PM UTC.'),true);
  assert.equal(looksSpammy('aaaaaaaaaaaaaaaa'),true);
  assert.equal(looksSpammy('gm'),false);
});


test('standalone room greetings are narrow proactive-reply exceptions',()=>{
  assert.equal(looksLikeStandaloneRoomGreeting('gm guys'),true);
  assert.equal(looksLikeStandaloneRoomGreeting('good evening everyone'),true);
  assert.equal(looksLikeStandaloneRoomGreeting('صباح الخير يا شباب'),true);
  assert.equal(looksLikeStandaloneRoomGreeting('مساء الخير يا جماعة'),true);
  assert.equal(looksLikeStandaloneRoomGreeting('hey Ahmed can you check this'),false);
  assert.equal(looksLikeStandaloneRoomGreeting('good morning, when is mint?'),false);
});

test('multilingual participation signals understand Arabic and configured bot name',()=>{
  assert.equal(looksLikeQuestion('ليه الماركت هادي كدا'),true);
  assert.equal(looksLikeQuestion('what do you think about eth'),true);
  assert.equal(looksLikeGreeting('صباح الخير يا شباب'),true);
  assert.equal(looksLikeGreeting('gm fam'),true);
  assert.equal(mentionsName('shaky what u think','Shaky'),true);
  assert.equal(mentionsName('shakyyyy','Shaky'),false);
});


test('source-link intent catches where/message-link followups',()=>{
  assert.equal(asksForMessageSource('did u open it? where?'),true);
  assert.equal(asksForMessageSource('where did u open it?'),true);
  assert.equal(asksForMessageSource('can you send the message link?'),true);
  assert.equal(asksForMessageSource('الرسالة فين ابعت اللينك'),true);
  assert.equal(asksForMessageSource('what is the mint price?'),false);
  assert.equal(asksForMessageSource('oh thnks'),false);
  assert.equal(asksForMessageSource('كيفك'),false);
  assert.equal(asksForMessageSource('why you send my message link?'),false);
  assert.equal(asksForMessageSource('where is eth going?'),false);
  assert.equal(discordMessageUrl('1','2','3'),'https://discord.com/channels/1/2/3');
});


test('knowledge entities isolate external collection facts and temporary facts expire',()=>{
  assert.equal(entityKeyFromName(null),'server');
  assert.equal(entityKeyFromName('Late Stage Archetypes'),'entity:late-stage-archetypes');
  assert.notEqual(entityKeyFromName('Late Stage Archetypes'),entityKeyFromName('Candle Broker'));
  const start=new Date('2026-08-18T00:00:00Z');
  const raid=deriveValidity('raid is live now',start,null);
  assert.ok(raid);
  assert.equal(raid!.getTime(),start.getTime()+36*60*60*1000);
  assert.equal(deriveValidity('supply is 5555',start,null),null);
  assert.equal(deriveValidity('complete the engage task to get the role',start,null),null);
});


test('casual responses never inherit Discord jump links from context',()=>{
  assert.equal(stripDiscordJumpLinks('no worries 👌\nhttps://discord.com/channels/1/2/3'),'no worries 👌');
  assert.equal(stripDiscordJumpLinks('normal https://opensea.io/collection/x link'),'normal https://opensea.io/collection/x link');
});


test('historical bot source classification ignores casual chat in operational channels',()=>{
  const casual:any={content:'no worries 👌',components:[],embeds:[],reference:null};
  const official:any={content:'mint checker is live https://example.com/checker',components:[],embeds:[],reference:null};
  const reply:any={content:'mint is live',components:[],embeds:[],reference:{messageId:'123'}};
  assert.equal(botPublishedReferenceKind(casual,['ANNOUNCEMENT']),null);
  assert.equal(botPublishedReferenceKind(official,['ANNOUNCEMENT']),'bot_official');
  assert.equal(botPublishedReferenceKind(reply,['ANNOUNCEMENT']),null);
});


test('procedural source-link policy stays off for ordinary chat',()=>{
  assert.equal(shouldAttachSourceMessage('oh thnks'),false);
  assert.equal(shouldAttachSourceMessage('كيفك'),false);
  assert.equal(shouldAttachSourceMessage('why you send my message link?'),false);
  assert.equal(shouldAttachSourceMessage('what role do you play in the community?'),false);
  assert.equal(shouldAttachSourceMessage('how do i get the holder role?'),true);
  assert.equal(shouldAttachSourceMessage('ازاي اجيب الرول ده'),true);
});


test('generic member capability answer stays short and does not volunteer admin internals',()=>{
  const answer=capabilityFallback('how can you help people here?','Shaky').toLowerCase();
  assert.match(answer,/twinkle|server/);
  assert.match(answer,/official/);
  assert.doesNotMatch(answer,/analytics|schedule|moderate|spam|kick|memory/);
  const profile=capabilityProfileForQuestion('how can you help people here?').join(' ').toLowerCase();
  assert.doesNotMatch(profile,/analytics|schedule|spam|kick|memory/);
});

test('specific capability questions still expose only the requested implemented detail',()=>{
  const moderation=capabilityProfileForQuestion('can you delete spam and kick people?').join(' ').toLowerCase();
  assert.match(moderation,/spam/);
  assert.match(moderation,/kick/);
  const replies=capabilityProfileForQuestion('do you reply to every message?').join(' ').toLowerCase();
  assert.match(replies,/reply/);
  assert.doesNotMatch(replies,/analytics|schedule/);
});

import { assessLinkSpam, domainAllowed, extractHttpUrls, normalizeSafeDomainInput } from '../src/core/linkSpam.js';

test('OpenSea links are allowed by default and never classified as spam links',()=>{
  const result=assessLinkSpam('mint here https://opensea.io/collection/cativo/overview',['opensea.io'],5,5);
  assert.equal(result.hasLinks,true);
  assert.equal(result.unsafe.length,0);
  assert.equal(result.spam,false);
  assert.equal(domainAllowed('drops.opensea.io',['opensea.io']),true);
});

test('obvious claim/connect-wallet link bait is classified as spam',()=>{
  const result=assessLinkSpam('claim now free mint reward connect your wallet https://evil-mint.example/claim',['opensea.io'],0,0);
  assert.equal(result.spam,true);
  assert.ok(result.score>=5);
});

test('one repeated ordinary link is not enough for an automatic spam strike',()=>{
  const once=assessLinkSpam('check https://random.example/x',['opensea.io'],1,1);
  assert.equal(once.spam,false);
  const repeated=assessLinkSpam('check https://random.example/x',['opensea.io'],3,5);
  assert.equal(repeated.spam,true);
});

test('ordinary multi-link Web3 chatter is not auto-deleted without stronger risk signals',()=>{
  const result=assessLinkSpam('refs: https://a.example/x https://b.example/y https://c.example/z',['opensea.io'],0,0);
  assert.equal(result.spam,false);
  assert.ok(result.score<6);
});

test('ordinary single external link is not blindly treated as spam',()=>{
  const result=assessLinkSpam('project article https://example.com/post',['opensea.io'],0,0);
  assert.equal(result.spam,false);
  assert.equal(extractHttpUrls('https://example.com/post',['opensea.io']).length,1);
  assert.equal(extractHttpUrls('example.com/post',['opensea.io']).length,1);
  assert.equal(extractHttpUrls('www.example.com/post',['opensea.io']).length,1);
  assert.equal(extractHttpUrls('myname.eth',['opensea.io']).length,0);
  assert.equal(normalizeSafeDomainInput('https://www.x.com/test'),'x.com');
});

test('self-capability profile knows actual moderation and reply abilities',()=>{
  assert.equal(isBotCapabilityQuestion('can you delete spam messages and kick people?'),true);
  assert.equal(isBotCapabilityQuestion('تقدر تمسح لينكات السبام وتطرد؟'),true);
  const answer=capabilityFallback('can you kick for spam?','Shaky').toLowerCase();
  assert.match(answer,/kick/);
  assert.match(answer,/strike 3/);
});

test('self-capability permissions describe real Discord limits and no automatic ban flow',()=>{
  assert.equal(isBotCapabilityQuestion('what are your permissions?'),true);
  const profile=capabilityProfileForQuestion('what are your permissions?').join(' ').toLowerCase();
  assert.match(profile,/permissions|role hierarchy/);
  assert.match(profile,/automatic ban/);
  const answer=capabilityFallback('what permissions do you have?','Shaky').toLowerCase();
  assert.match(answer,/discord permissions/);
  assert.match(answer,/no automatic ban|there is no automatic ban/);
});

import { explicitlyNotForBot, looksLikeDirectNameCall, looksLikeDirectRequest, looksLikeMemoryRecall, memorySearchTerms } from '../src/core/replyIntent.js';

test('reply intent recognizes direct bot requests without treating human chatter as direct',()=>{
  assert.equal(looksLikeDirectRequest('can you check this mint for me?'),true);
  assert.equal(looksLikeDirectRequest('عايزك تشوف المينت ده'),true);
  assert.equal(looksLikeDirectRequest('eth looks dead today'),false);
  assert.equal(explicitlyNotForBot('مش بكلمك انا بكلم احمد'),true);
  assert.equal(explicitlyNotForBot("wasn't talking to you bro"),true);
  assert.equal(looksLikeDirectNameCall('Shaky what u think','Shaky'),true);
  assert.equal(looksLikeDirectNameCall('i think Shaky is broken','Shaky'),false);
  assert.equal(looksLikeDirectNameCall('what do you think Shaky?','Shaky'),true);
});

test('long-term memory helpers detect recall requests and keep useful topic terms',()=>{
  assert.equal(looksLikeMemoryRecall('فاكر انا قلتلك شغلي ايه؟'),true);
  assert.equal(looksLikeMemoryRecall('do you remember what I told you about my project?'),true);
  const terms=memorySearchTerms('فاكر انا قلتلك عن مشروع Egyptian Punks والمينت؟');
  assert.ok(terms.includes('مشروع'));
  assert.ok(terms.includes('egyptian'));
  assert.ok(terms.includes('punks'));
  assert.ok(terms.includes('مينت'));
});


import { extractTweetUrl, looksLikeRaidCreationRequest, parseRaidRequest, raidActionsFromText, raidDurationHoursFromText, raidPointsFromText, roleNameFromHandle } from '../src/core/raid.js';

test('raid assistant recognizes explicit trusted raid requests with X status links',()=>{
  const url='https://x.com/audio_maps/status/1234567890123456789';
  assert.equal(extractTweetUrl(`need raids for this ${url}`),url);
  assert.equal(looksLikeRaidCreationRequest(`i need raids for this post ${url}`),true);
  assert.equal(looksLikeRaidCreationRequest(`nice raid numbers ${url}`),false);
  assert.equal(looksLikeRaidCreationRequest(`عايز رايد للبوست ده ${url}`),true);
});

test('raid assistant parses defaults and interaction combinations',()=>{
  const url='https://x.com/audio_maps/status/1234567890123456789';
  const base=parseRaidRequest(`i need raids for this post ${url}`)!;
  assert.deepEqual(base.actions,['Like','Comment']);
  assert.equal(base.durationHours,24);
  assert.equal(base.totalPoints,3);
  assert.equal(base.rewardRoleName,'Audio Maps');
  assert.deepEqual(raidActionsFromText('like only'),['Like']);
  assert.deepEqual(raidActionsFromText('like + retweet + comment'),['Like','Retweet','Comment']);
  assert.deepEqual(raidActionsFromText('التلاته'),['Like','Retweet','Comment']);
  assert.equal(raidDurationHoursFromText('48 hours'),48);
  assert.equal(raidPointsFromText('points: 5'),5);
  assert.equal(roleNameFromHandle('audio_maps'),'Audio Maps');
});

import { classifyExternalUrl } from '../src/core/externalLinks.js';
import { nftKnowledgeContext } from '../src/core/nftKnowledge.js';
import { chooseFcfsCandidate, normalizeOpenSeaStages } from '../src/core/openSeaDrop.js';

test('external link semantics distinguish mint pages from X posts and explorer pages',()=>{
  const os=classifyExternalUrl('https://opensea.io/collection/audiomaps/overview');
  assert.equal(os.kind,'opensea_collection');
  assert.equal(os.slug,'audiomaps');
  const tweet=classifyExternalUrl('https://x.com/audio_maps/status/123456789');
  assert.equal(tweet.kind,'x_post');
  assert.equal(tweet.handle,'audio_maps');
  assert.equal(tweet.statusId,'123456789');
  assert.equal(classifyExternalUrl('https://x.com/audio_maps').kind,'x_profile');
  assert.equal(classifyExternalUrl('https://etherscan.io/address/0x0000000000000000000000000000000000000000').kind,'block_explorer_address');
});

test('bundled NFT reference retrieves stable standards without project facts',()=>{
  const erc=nftKnowledgeContext('what is ERC-721 and royalties?').toLowerCase();
  assert.match(erc,/erc-721/);
  assert.match(erc,/erc-2981|royalt/);
  const mint=nftKnowledgeContext('free mint gas and public fcfs').toLowerCase();
  assert.match(mint,/gas/);
  assert.match(mint,/fcfs/);
});

test('OpenSea stage normalization preserves platform order and finds public/FCFS equivalent',()=>{
  const stages=normalizeOpenSeaStages({drop:{stages:[
    {name:'Allowlist',start_time:'2026-08-20T15:00:00Z',allowlist:{root:'0xabc'}},
    {name:'Public',start_time:'2026-08-20T17:00:00Z',is_public:true,price:'0.001 ETH'},
  ]}});
  assert.equal(stages.length,2);
  assert.equal(stages[0]!.number,1);
  assert.equal(stages[1]!.number,2);
  assert.equal(stages[1]!.access,'public');
  assert.equal(stages[1]!.startAt,'2026-08-20T17:00:00.000Z');
  const candidate=chooseFcfsCandidate(stages);
  assert.equal(candidate?.stage.number,2);
  assert.ok((candidate?.confidence??0)>=0.9);
});

test('OpenSea auto-close candidate never guesses that an unknown final stage is public',()=>{
  const stages=normalizeOpenSeaStages({stages:[
    {name:'Stage One',start_time:'2026-08-20T15:00:00Z',allowlist:{root:'0xabc'}},
    {name:'Stage Two',start_time:'2026-08-20T17:00:00Z'},
  ]});
  assert.equal(stages[1]?.access,'unknown');
  assert.equal(chooseFcfsCandidate(stages),null);
});

test('OpenSea API storage order is normalized to website mint-schedule numbering',()=>{
  const stages=normalizeOpenSeaStages({stages:[
    {name:'Public stage',start_time:'2026-08-19T07:00:00Z',is_public:true},
    {name:'Team',start_time:'2026-08-19T04:00:00Z',allowlist:{root:'0xteam'}},
    {name:'GTD',start_time:'2026-08-19T05:00:00Z',allowlist:{root:'0xgtd'}},
    {name:'FCFS',start_time:'2026-08-19T06:00:00Z',allowlist:{root:'0xfcfs'}},
  ]});
  assert.deepEqual(stages.map(stage=>[stage.number,stage.name]),[
    [1,'Team'],[2,'GTD'],[3,'FCFS'],[4,'Public stage'],
  ]);
  assert.equal(stages[2]!.access,'restricted');
  assert.equal(stages[3]!.access,'public');
  const candidate=chooseFcfsCandidate(stages);
  assert.equal(candidate?.stage.name,'FCFS');
  assert.equal(candidate?.stage.number,3);
  assert.equal(candidate?.confidence,0.99);
});

test('OpenSea public stage is kept last when timestamps are missing',()=>{
  const stages=normalizeOpenSeaStages({stages:[
    {name:'Public stage',is_public:true},
    {name:'Team',allowlist:{root:'0xteam'}},
    {name:'GTD',allowlist:{root:'0xgtd'}},
    {name:'FCFS',allowlist:{root:'0xfcfs'}},
  ]});
  assert.deepEqual(stages.map(stage=>stage.name),['Team','GTD','FCFS','Public stage']);
  assert.equal(chooseFcfsCandidate(stages)?.stage.number,3);
});


test('member identity distinguishes founder, team, community, bots, and trusted authority',async()=>{
  const settings:any={
    async getIdentityRoles(){return {FOUNDER:['founder-role'],TEAM:['team-role'],COMMUNITY:['member-role'],BOT:['bot-role']};},
    async getTrustedRoles(){return ['trusted-role'];},
  };
  const service=new TrustedTeamService(settings);
  const member=(id:string,roles:string[],bot=false):any=>({id,user:{bot},guild:{id:'g',ownerId:'owner'},roles:{cache:{keys:()=>roles.values()}}});
  assert.equal(await service.identity(member('owner',[])),'FOUNDER');
  assert.equal(await service.identity(member('cofounder',['founder-role'])),'FOUNDER');
  assert.equal(await service.identity(member('staff',['team-role'])),'TEAM');
  assert.equal(await service.isTrusted(member('staff',['team-role'])),false);
  assert.equal(await service.identity(member('trusted',['trusted-role'])),'TEAM');
  assert.equal(await service.isTrusted(member('trusted',['trusted-role'])),true);
  assert.equal(await service.identity(member('person',['member-role'])),'COMMUNITY');
  assert.equal(await service.identity(member('robot',[],true)),'BOT');
  assert.equal(await service.classify(member('owner',[])),'TEAM');
});

assert.equal(looksLikeLowValueAcknowledgement('Yeahh'), true);
assert.equal(looksLikeLowValueAcknowledgement('nice'), true);
assert.equal(looksLikeLowValueAcknowledgement('😂'), true);
assert.equal(looksLikeLowValueAcknowledgement('🔥'), true);
assert.equal(looksLikeLowValueAcknowledgement('yeah but when is mint?'), false);


import { acoBoundaryReply, isAcoOperationalContext, isAcoOperationRequest, shouldRedirectAcoOperation } from '../src/core/acoBoundary.js';

test('AI Mod refuses ACO operations instead of offering to relay them',()=>{
  assert.equal(isAcoOperationRequest('can you open an aco request for this collection test'),true);
  assert.equal(isAcoOperationRequest('ممكن تعمل ACO request للكولكشن ده'),true);
  assert.equal(isAcoOperationRequest('what does ACO mean?'),false);
  assert.equal(isAcoOperationalContext("sure, send me the OpenSea collection link and I'll pass it to the ACO service"),true);
  assert.match(acoBoundaryReply().toLowerCase(),/use \*\*request aco\*\* there/);
  assert.match(acoBoundaryReply().toLowerCase(),/can't create, submit, forward, or relay/);
});

test('a bare OpenSea link after ACO operational context is redirected to the ACO Service panel',()=>{
  const link='https://opensea.io/collection/rh-bandits/overview';
  assert.equal(shouldRedirectAcoOperation(link,["send me the OpenSea collection link and I'll pass it to the ACO service"]),true);
  assert.equal(shouldRedirectAcoOperation('did you do it?',["send me the OpenSea collection link and I'll pass it to the ACO service"]),true);
  assert.equal(shouldRedirectAcoOperation('خلص؟',["send me the OpenSea collection link and I'll pass it to the ACO service"]),true);
  assert.equal(shouldRedirectAcoOperation(link,['check the floor on this collection']),false);
  assert.equal(shouldRedirectAcoOperation(`what is the floor for ${link}`,['we discussed an ACO yesterday']),false);
});

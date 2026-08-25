import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  EmbedBuilder,
  ModalBuilder,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  PermissionFlagsBits,
  type ButtonInteraction,
  type ChannelSelectMenuInteraction,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
  type RoleSelectMenuInteraction,
  type StringSelectMenuInteraction,
  type Guild,
} from 'discord.js';
import { SettingsRepository } from '../repositories/settingsRepository.js';
import { env } from '../config/env.js';
import { canBootstrap } from '../core/permissions.js';
import type { ChannelKind } from '../types.js';

const CHANNEL_KINDS:ChannelKind[]=['AI_WRITE','GENERAL','TEAM_HELP','ANNOUNCEMENT','ENGAGEMENT','SUCCESS'];
const MULTI_CHANNEL_KINDS=new Set<ChannelKind>(['AI_WRITE','ANNOUNCEMENT','ENGAGEMENT']);
const IDENTITY_TYPES=['FOUNDER','TEAM','COMMUNITY','BOT'] as const;
type IdentityType=(typeof IDENTITY_TYPES)[number];
type SetupPage='home'|'general'|'channels'|'roles'|'greetings';
type SetupInteraction=ChatInputCommandInteraction|ButtonInteraction|StringSelectMenuInteraction|RoleSelectMenuInteraction|ChannelSelectMenuInteraction|ModalSubmitInteraction;

function trunc(value:string,max=1000):string{return value.length<=max?value:`${value.slice(0,max-1)}…`;}
function mentionRoles(ids:string[]):string{return ids.length?ids.map(id=>`<@&${id}>`).join(', '):'None';}
function mentionChannels(ids:string[]):string{return ids.length?ids.map(id=>`<#${id}>`).join(', '):'Not configured';}
function channelLabel(kind:ChannelKind):string{
  switch(kind){
    case 'AI_WRITE':return 'AI chat / write';
    case 'GENERAL':return 'General / greetings';
    case 'TEAM_HELP':return 'Team help / escalation';
    case 'ANNOUNCEMENT':return 'Announcements';
    case 'ENGAGEMENT':return 'Engagement';
    case 'SUCCESS':return 'Success / Results';
  }
}
function identityLabel(type:IdentityType|'TRUSTED'):string{
  if(type==='FOUNDER')return 'Founder / Owner';
  if(type==='TEAM')return 'Team';
  if(type==='COMMUNITY')return 'Community';
  if(type==='BOT')return 'Bot roles';
  return 'Trusted official roles';
}

export class SetupPanel {
  constructor(private readonly settings=new SettingsRepository()){}

  private async authorized(i:SetupInteraction):Promise<boolean>{
    if(!i.guildId||!i.guild){await (i as any).reply({ephemeral:true,content:'Setup only works inside a server.'});return false;}
    if(!canBootstrap(i.user.id,i.guild.ownerId,env.bootstrapOwnerId)){await (i as any).reply({ephemeral:true,content:'Only the server owner/bootstrap owner can change setup.'});return false;}
    await this.settings.ensureGuild(i.guildId,env.timezone,env.participationLevel,env.teamPrereminderMinutes);
    return true;
  }

  private async state(guildId:string){
    const [guild,trusted,identities,channels]=await Promise.all([
      this.settings.getGuild(guildId),
      this.settings.getTrustedRoles(guildId),
      this.settings.getIdentityRoles(guildId),
      this.settings.getAllChannels(guildId),
    ]);
    return {guild,trusted,identities,channels};
  }

  private nav(page:SetupPage){
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId('setup:page:general').setLabel('General').setStyle(page==='general'?ButtonStyle.Primary:ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('setup:page:channels').setLabel('Channels').setStyle(page==='channels'?ButtonStyle.Primary:ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('setup:page:roles').setLabel('Roles').setStyle(page==='roles'?ButtonStyle.Primary:ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('setup:page:greetings').setLabel('Greetings').setStyle(page==='greetings'?ButtonStyle.Primary:ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('setup:page:home').setLabel('Overview').setStyle(page==='home'?ButtonStyle.Primary:ButtonStyle.Secondary),
    );
  }

  private async payload(guildId:string,page:SetupPage,guild?:Guild|null){
    const s=await this.state(guildId);const g=s.guild;
    const embed=new EmbedBuilder().setTitle('⚙️ Shaky Setup Panel').setFooter({text:'Changes save immediately • only the server owner/bootstrap owner can use this panel'});
    const components:Array<ActionRowBuilder<any>>=[];

    if(page==='home'){
      embed.setDescription('Everything in the old `/setup ...` commands is now visible here. Use the buttons below to configure Shaky without memorizing commands.')
        .addFields(
          {name:'General',value:trunc(`**Name:** ${g?.bot_display_name??'Shaky'}\n**Timezone:** ${g?.timezone??env.timezone}\n**Engagement:** ${g?.engagement_level??env.participationLevel}\n**Proactive chat:** ${g?.proactive_chat_enabled===false?'Off':'On'}`),inline:true},
          {name:'Greetings',value:trunc(`**Morning:** ${g?.morning_time??'Off'}\n**Evening:** ${g?.evening_time??'Off'}\n**Morning ping:** ${g?.morning_greeting_role_id?`<@&${g.morning_greeting_role_id}>`:'None'}`),inline:true},
          {name:'Roles',value:trunc(`**Founder:** server owner automatic${s.identities.FOUNDER.length?` + ${mentionRoles(s.identities.FOUNDER)}`:''}\n**Team:** ${mentionRoles(s.identities.TEAM)}\n**Community:** ${s.identities.COMMUNITY.length?mentionRoles(s.identities.COMMUNITY):'Everyone else (fallback)'}\n**Bots:** ${s.identities.BOT.length?mentionRoles(s.identities.BOT):'Discord bot accounts (automatic)'}\n**Trusted:** ${mentionRoles(s.trusted)}`)},
          {name:'Channels',value:trunc(CHANNEL_KINDS.map(k=>`**${channelLabel(k)}:** ${mentionChannels(s.channels[k]??[])}`).join('\n'))},
          {name:'Setup health',value:(()=>{const me=guild?.members.me;const channelOk=(kind:ChannelKind)=>{const ids=s.channels[kind]??[];if(!ids.length||!guild||!me)return false;return ids.every(id=>{const c=guild.channels.cache.get(id);const p=c?.permissionsFor(me);return !!p?.has(PermissionFlagsBits.ViewChannel)&&!!p?.has(PermissionFlagsBits.SendMessages)&&!!p?.has(PermissionFlagsBits.ReadMessageHistory);});};const mod=!!me?.permissions.has(PermissionFlagsBits.ManageMessages);const kick=!!me?.permissions.has(PermissionFlagsBits.KickMembers);return `${channelOk('AI_WRITE')?'✅':'⚠️'} AI chat/write   ${channelOk('TEAM_HELP')?'✅':'⚠️'} Team help
${mod?'✅':'⚠️'} Manage Messages   ${kick?'✅':'⚠️'} Kick Members`;})(),inline:false},
          {name:'Automatic / system behavior',value:'Reads every text/announcement channel it can view. Scheduling, greetings, moderation, memory, and proactive chat remain in this AI Mod; ACO runs in the separate ACO Service bot.',inline:false},
        );
      components.push(this.nav('home'));
      return {embeds:[embed],components};
    }

    if(page==='general'){
      embed.setDescription('Core personality and server settings.')
        .addFields(
          {name:'Bot name',value:`**${g?.bot_display_name??'Shaky'}**`,inline:true},
          {name:'Timezone',value:`**${g?.timezone??env.timezone}**`,inline:true},
          {name:'Engagement level',value:`**${g?.engagement_level??env.participationLevel}**`,inline:true},
          {name:'Proactive chat',value:g?.proactive_chat_enabled===false?'**Off**':'**On**',inline:true},
        );
      components.push(new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId('setup:edit:general').setLabel('Edit general settings').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('setup:toggle:proactive').setLabel(g?.proactive_chat_enabled===false?'Enable proactive':'Disable proactive').setStyle(g?.proactive_chat_enabled===false?ButtonStyle.Success:ButtonStyle.Secondary),
      ),this.nav('general'));
      return {embeds:[embed],components};
    }

    if(page==='channels'){
      embed.setDescription('Choose a channel type, then select the channel(s) Shaky should use. Multi-channel types are marked below.')
        .addFields(...CHANNEL_KINDS.map(k=>({name:`${channelLabel(k)}${MULTI_CHANNEL_KINDS.has(k)?' • multi':''}`,value:trunc(mentionChannels(s.channels[k]??[])),inline:true})));
      const select=new StringSelectMenuBuilder().setCustomId('setup:channel-kind').setPlaceholder('Choose a channel type to configure').addOptions(
        ...CHANNEL_KINDS.map(k=>({label:channelLabel(k),value:k,description:MULTI_CHANNEL_KINDS.has(k)?'Can use multiple channels':'Uses one primary channel'})),
      );
      components.push(new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(select),this.nav('channels'));
      return {embeds:[embed],components};
    }

    if(page==='roles'){
      embed.setDescription('Role meaning and trust are separate. A Team role does not become an official source unless it is also Trusted. The Discord server owner is always Founder + Trusted automatically.')
        .addFields(
          {name:'Founder / Owner',value:trunc(`Server owner automatic${s.identities.FOUNDER.length?` + ${mentionRoles(s.identities.FOUNDER)}`:''}`),inline:true},
          {name:'Team',value:trunc(mentionRoles(s.identities.TEAM)),inline:true},
          {name:'Community',value:trunc(s.identities.COMMUNITY.length?mentionRoles(s.identities.COMMUNITY):'Everyone else (fallback)'),inline:true},
          {name:'Bot roles',value:trunc(s.identities.BOT.length?mentionRoles(s.identities.BOT):'Discord bot accounts (automatic)'),inline:true},
          {name:'Trusted official',value:trunc(mentionRoles(s.trusted)),inline:true},
        );
      components.push(
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder().setCustomId('setup:role-page:FOUNDER').setLabel('Founder').setStyle(ButtonStyle.Secondary),
          new ButtonBuilder().setCustomId('setup:role-page:TEAM').setLabel('Team').setStyle(ButtonStyle.Secondary),
          new ButtonBuilder().setCustomId('setup:role-page:COMMUNITY').setLabel('Community').setStyle(ButtonStyle.Secondary),
          new ButtonBuilder().setCustomId('setup:role-page:BOT').setLabel('Bots').setStyle(ButtonStyle.Secondary),
          new ButtonBuilder().setCustomId('setup:role-page:TRUSTED').setLabel('Trusted').setStyle(ButtonStyle.Secondary),
        ),
        this.nav('roles'),
      );
      return {embeds:[embed],components};
    }

    embed.setDescription('Daily greeting schedule and morning ping role. Use `off` to disable a greeting.')
      .addFields(
        {name:'Morning',value:`**${g?.morning_time??'Off'}**`,inline:true},
        {name:'Evening',value:`**${g?.evening_time??'Off'}**`,inline:true},
        {name:'Morning ping role',value:g?.morning_greeting_role_id?`<@&${g.morning_greeting_role_id}>`:'None',inline:true},
        {name:'Timezone used',value:`**${g?.timezone??env.timezone}**`,inline:true},
      );
    const roleSelect=new RoleSelectMenuBuilder().setCustomId('setup:greeting-role').setPlaceholder('Set/change morning ping role').setMinValues(1).setMaxValues(1);
    components.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder().setCustomId('setup:edit:greetings').setLabel('Edit morning/evening times').setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId('setup:clear:greeting-role').setLabel('Clear morning ping role').setStyle(ButtonStyle.Secondary),
      ),
      new ActionRowBuilder<RoleSelectMenuBuilder>().addComponents(roleSelect),
      this.nav('greetings'),
    );
    return {embeds:[embed],components};
  }

  private async detailRolePayload(guildId:string,type:IdentityType|'TRUSTED'){
    const s=await this.state(guildId);const current=type==='TRUSTED'?s.trusted:s.identities[type];
    const embed=new EmbedBuilder().setTitle(`⚙️ Roles → ${identityLabel(type)}`).setDescription(`Current: ${trunc(mentionRoles(current))}\n\nSelect **all** roles you want in this category. Saving replaces the current list for this category.`);
    if(type==='FOUNDER')embed.addFields({name:'Automatic rule',value:'The Discord server owner is Founder + Trusted even if no Founder role is configured.'});
    if(type==='TRUSTED')embed.addFields({name:'What Trusted means',value:'Messages from these roles may become official server knowledge and they can use trusted-team admin actions.'});
    const select=new RoleSelectMenuBuilder().setCustomId(`setup:role-set:${type}`).setPlaceholder(`Select ${identityLabel(type)} role(s)`).setMinValues(1).setMaxValues(10);
    const row=new ActionRowBuilder<RoleSelectMenuBuilder>().addComponents(select);
    const buttons=new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`setup:role-clear:${type}`).setLabel('Clear this category').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('setup:page:roles').setLabel('Back to roles').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('setup:page:home').setLabel('Overview').setStyle(ButtonStyle.Secondary),
    );
    return {embeds:[embed],components:[row,buttons]};
  }

  private async detailChannelPayload(guildId:string,kind:ChannelKind){
    const s=await this.state(guildId);const current=s.channels[kind]??[];const multi=MULTI_CHANNEL_KINDS.has(kind);
    const embed=new EmbedBuilder().setTitle(`⚙️ Channels → ${channelLabel(kind)}`).setDescription(`Current: ${trunc(mentionChannels(current))}\n\n${multi?'Select all channels Shaky should use for this type.':'Select the one primary channel Shaky should use for this type.'}`);
    const select=new ChannelSelectMenuBuilder().setCustomId(`setup:channel-set:${kind}`).setPlaceholder(multi?'Select channel(s)':'Select channel').setMinValues(1).setMaxValues(multi?10:1).addChannelTypes(ChannelType.GuildText,ChannelType.GuildAnnouncement);
    const row=new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(select);
    const buttons=new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder().setCustomId(`setup:channel-clear:${kind}`).setLabel('Clear this channel setting').setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId('setup:page:channels').setLabel('Back to channels').setStyle(ButtonStyle.Secondary),
      new ButtonBuilder().setCustomId('setup:page:home').setLabel('Overview').setStyle(ButtonStyle.Secondary),
    );
    return {embeds:[embed],components:[row,buttons]};
  }

  async open(i:ChatInputCommandInteraction):Promise<void>{
    if(!(await this.authorized(i)))return;
    await i.reply({ephemeral:true,...await this.payload(i.guildId!,'home',i.guild)});
  }

  async handleButton(i:ButtonInteraction):Promise<void>{
    if(!(await this.authorized(i)))return;const parts=i.customId.split(':');
    if(parts[1]==='page'){
      const page=parts[2] as SetupPage;if(!['home','general','channels','roles','greetings'].includes(page))return;
      await i.update(await this.payload(i.guildId!,page,i.guild));return;
    }
    if(parts[1]==='role-page'){
      const type=parts[2] as IdentityType|'TRUSTED';if(![...IDENTITY_TYPES,'TRUSTED'].includes(type))return;
      await i.update(await this.detailRolePayload(i.guildId!,type));return;
    }
    if(parts[1]==='role-clear'){
      const type=parts[2] as IdentityType|'TRUSTED';if(![...IDENTITY_TYPES,'TRUSTED'].includes(type))return;
      if(type==='TRUSTED')await this.settings.setTrustedRoles(i.guildId!,[],i.guild!.ownerId);else await this.settings.setIdentityRoles(i.guildId!,type,[],i.guild!.ownerId);
      if(type==='TRUSTED'||type==='FOUNDER')await this.settings.resetHistoryBackfill(i.guildId!);
      await i.update(await this.detailRolePayload(i.guildId!,type));return;
    }
    if(parts[1]==='channel-clear'){
      const kind=parts[2] as ChannelKind;if(!CHANNEL_KINDS.includes(kind))return;
      await this.settings.replaceChannels(i.guildId!,kind,[]);await i.update(await this.detailChannelPayload(i.guildId!,kind));return;
    }
    if(parts[1]==='toggle'&&parts[2]==='proactive'){
      const g=await this.settings.getGuild(i.guildId!);await this.settings.setProactiveChat(i.guildId!,g?.proactive_chat_enabled===false);
      await i.update(await this.payload(i.guildId!,'general',i.guild));return;
    }
    if(parts[1]==='clear'&&parts[2]==='greeting-role'){
      await this.settings.setMorningGreetingRole(i.guildId!,null);await i.update(await this.payload(i.guildId!,'greetings',i.guild));return;
    }
    if(parts[1]==='edit'&&parts[2]==='general'){
      const g=await this.settings.getGuild(i.guildId!);
      const modal=new ModalBuilder().setCustomId('setup:modal:general').setTitle('Shaky — General Settings');
      const name=new TextInputBuilder().setCustomId('name').setLabel('Bot call name').setStyle(TextInputStyle.Short).setRequired(true).setMinLength(2).setMaxLength(40).setValue(String(g?.bot_display_name??'Shaky'));
      const timezone=new TextInputBuilder().setCustomId('timezone').setLabel('Timezone (IANA)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(80).setValue(String(g?.timezone??env.timezone));
      const engagement=new TextInputBuilder().setCustomId('engagement').setLabel('Engagement level (0 to 1)').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(6).setValue(String(g?.engagement_level??env.participationLevel));
      modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(name),new ActionRowBuilder<TextInputBuilder>().addComponents(timezone),new ActionRowBuilder<TextInputBuilder>().addComponents(engagement));
      await i.showModal(modal);return;
    }
    if(parts[1]==='edit'&&parts[2]==='greetings'){
      const g=await this.settings.getGuild(i.guildId!);
      const modal=new ModalBuilder().setCustomId('setup:modal:greetings').setTitle('Shaky — Greeting Times');
      const morning=new TextInputBuilder().setCustomId('morning').setLabel('Morning HH:MM or off').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(5).setValue(g?.morning_time?String(g.morning_time).slice(0,5):'off');
      const evening=new TextInputBuilder().setCustomId('evening').setLabel('Evening HH:MM or off').setStyle(TextInputStyle.Short).setRequired(true).setMaxLength(5).setValue(g?.evening_time?String(g.evening_time).slice(0,5):'off');
      modal.addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(morning),new ActionRowBuilder<TextInputBuilder>().addComponents(evening));
      await i.showModal(modal);return;
    }
  }

  async handleStringSelect(i:StringSelectMenuInteraction):Promise<void>{
    if(!(await this.authorized(i)))return;
    if(i.customId!=='setup:channel-kind')return;const kind=i.values[0] as ChannelKind|undefined;if(!kind||!CHANNEL_KINDS.includes(kind))return;
    await i.update(await this.detailChannelPayload(i.guildId!,kind));
  }

  async handleRoleSelect(i:RoleSelectMenuInteraction):Promise<void>{
    if(!(await this.authorized(i)))return;
    if(i.customId==='setup:greeting-role'){
      const roleId=i.values[0];if(!roleId)return;await this.settings.setMorningGreetingRole(i.guildId!,roleId);await i.update(await this.payload(i.guildId!,'greetings',i.guild));return;
    }
    if(!i.customId.startsWith('setup:role-set:'))return;const type=i.customId.split(':')[2] as IdentityType|'TRUSTED';if(![...IDENTITY_TYPES,'TRUSTED'].includes(type))return;
    const roleIds=[...new Set(i.values)];
    if(type==='TRUSTED')await this.settings.setTrustedRoles(i.guildId!,roleIds,i.guild!.ownerId);else await this.settings.setIdentityRoles(i.guildId!,type,roleIds,i.guild!.ownerId);
    if(type==='TRUSTED'||type==='FOUNDER')await this.settings.resetHistoryBackfill(i.guildId!);
    await i.update(await this.detailRolePayload(i.guildId!,type));
  }

  async handleChannelSelect(i:ChannelSelectMenuInteraction):Promise<void>{
    if(!(await this.authorized(i)))return;
    if(!i.customId.startsWith('setup:channel-set:'))return;const kind=i.customId.split(':')[2] as ChannelKind;if(!CHANNEL_KINDS.includes(kind))return;
    const values=MULTI_CHANNEL_KINDS.has(kind)?i.values.slice(0,10):i.values.slice(0,1);await this.settings.replaceChannels(i.guildId!,kind,values);await i.update(await this.detailChannelPayload(i.guildId!,kind));
  }

  async handleModal(i:ModalSubmitInteraction):Promise<void>{
    if(!(await this.authorized(i)))return;
    if(i.customId==='setup:modal:general'){
      const name=i.fields.getTextInputValue('name').trim();const timezone=i.fields.getTextInputValue('timezone').trim();const raw=i.fields.getTextInputValue('engagement').trim();const engagement=Number(raw);
      if(name.length<2||name.length>40){await i.reply({ephemeral:true,content:'Bot name must be 2–40 characters.'});return;}
      try{Intl.DateTimeFormat('en-US',{timeZone:timezone}).format(new Date());}catch{await i.reply({ephemeral:true,content:'Invalid timezone. Example: `Africa/Cairo`.'});return;}
      if(!Number.isFinite(engagement)||engagement<0||engagement>1){await i.reply({ephemeral:true,content:'Engagement must be a number from 0 to 1.'});return;}
      await this.settings.setGeneralSettings(i.guildId!,{botDisplayName:name,timezone,engagementLevel:engagement});
      const payload=await this.payload(i.guildId!,'general',i.guild);if(i.isFromMessage())await i.update(payload);else await i.reply({ephemeral:true,...payload});return;
    }
    if(i.customId==='setup:modal:greetings'){
      const morning=i.fields.getTextInputValue('morning').trim().toLowerCase();const evening=i.fields.getTextInputValue('evening').trim().toLowerCase();const valid=(v:string)=>v==='off'||/^([01]\d|2[0-3]):[0-5]\d$/.test(v);
      if(!valid(morning)||!valid(evening)){await i.reply({ephemeral:true,content:'Use `HH:MM` in 24-hour format or `off`.'});return;}
      await this.settings.setGreetingTimes(i.guildId!,morning==='off'?null:morning,evening==='off'?null:evening);
      const payload=await this.payload(i.guildId!,'greetings',i.guild);if(i.isFromMessage())await i.update(payload);else await i.reply({ephemeral:true,...payload});return;
    }
  }
}

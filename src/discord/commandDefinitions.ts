import { SlashCommandBuilder } from 'discord.js';


export const commands = [
  new SlashCommandBuilder().setName('setup').setDescription('Open the full Shaky setup control panel'),
  new SlashCommandBuilder().setName('moderation').setDescription('Spam-link moderation controls')
    .addSubcommandGroup(g=>g.setName('allow').setDescription('Manage safe link domains')
      .addSubcommand(s=>s.setName('add').setDescription('Allow a domain').addStringOption(o=>o.setName('domain').setDescription('Example: x.com').setRequired(true)))
      .addSubcommand(s=>s.setName('remove').setDescription('Remove an allowed domain').addStringOption(o=>o.setName('domain').setDescription('Example: x.com').setRequired(true)))
      .addSubcommand(s=>s.setName('list').setDescription('List allowed domains')))
    .addSubcommand(s=>s.setName('strikes').setDescription('Show spam-link strikes for a member').addUserOption(o=>o.setName('member').setDescription('Member').setRequired(true)))
    .addSubcommand(s=>s.setName('reset').setDescription('Reset spam-link strikes for a member').addUserOption(o=>o.setName('member').setDescription('Member').setRequired(true))),
  new SlashCommandBuilder().setName('knowledge').setDescription('Inspect or correct Shaky official knowledge')
    .addSubcommand(s=>s.setName('recent').setDescription('Show recent learned facts').addIntegerOption(o=>o.setName('limit').setDescription('Results').setMinValue(1).setMaxValue(20)))
    .addSubcommand(s=>s.setName('search').setDescription('Search learned facts').addStringOption(o=>o.setName('query').setDescription('What to search').setRequired(true)).addIntegerOption(o=>o.setName('limit').setDescription('Results').setMinValue(1).setMaxValue(20)))
    .addSubcommand(s=>s.setName('forget').setDescription('Retract a knowledge entry').addStringOption(o=>o.setName('id').setDescription('Knowledge ID, e.g. K-12 or 12').setRequired(true)))
    .addSubcommand(s=>s.setName('correct').setDescription('Add a trusted correction').addStringOption(o=>o.setName('content').setDescription('Correct official fact').setRequired(true)).addStringOption(o=>o.setName('fact-key').setDescription('Stable key such as mint_date')).addStringOption(o=>o.setName('entity').setDescription('External project/collection name; omit for server/Twinkle')))
    .addSubcommand(s=>s.setName('source').setDescription('Show the source of a knowledge entry').addStringOption(o=>o.setName('id').setDescription('Knowledge ID, e.g. K-12 or 12').setRequired(true))),
  new SlashCommandBuilder().setName('ai-usage').setDescription('Show recent AI request/token usage').addIntegerOption(o=>o.setName('days').setDescription('Days').setMinValue(1).setMaxValue(90)),
  new SlashCommandBuilder().setName('analytics').setDescription('Community analytics excluding team and bots')
    .addSubcommand(s=>s.setName('top').setDescription('Top active community members').addIntegerOption(o=>o.setName('days').setDescription('Days').setMinValue(1).setMaxValue(90)).addIntegerOption(o=>o.setName('limit').setDescription('Results').setMinValue(1).setMaxValue(25)))
    .addSubcommand(s=>s.setName('inactive').setDescription('Inactive community members').addIntegerOption(o=>o.setName('days').setDescription('Inactive days').setMinValue(1).setMaxValue(365)).addIntegerOption(o=>o.setName('limit').setDescription('Results').setMinValue(1).setMaxValue(25))),
].map(c=>c.toJSON());

export const commandNames = commands.map(command=>command.name);

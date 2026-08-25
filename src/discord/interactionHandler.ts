import type { Interaction } from 'discord.js';
import { handleCommand } from './commandHandler.js';
import { SetupPanel } from './setupPanel.js';

const setupPanel=new SetupPanel();

export async function handleInteraction(i:Interaction):Promise<void>{
  if(i.isChatInputCommand()){await handleCommand(i);return;}
  if(i.isButton()){
    if(i.customId.startsWith('setup:')){await setupPanel.handleButton(i);return;}
  }
  if(i.isStringSelectMenu()&&i.customId.startsWith('setup:')){await setupPanel.handleStringSelect(i);return;}
  if(i.isRoleSelectMenu()&&i.customId.startsWith('setup:')){await setupPanel.handleRoleSelect(i);return;}
  if(i.isChannelSelectMenu()&&i.customId.startsWith('setup:')){await setupPanel.handleChannelSelect(i);return;}
  if(i.isModalSubmit()&&i.customId.startsWith('setup:')){await setupPanel.handleModal(i);return;}
}

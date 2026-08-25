import { REST, Routes } from 'discord.js';
import { env } from '../config/env.js';
import { commands } from './commandDefinitions.js';

async function main(){
  if(!env.discordClientId){
    throw new Error('DISCORD_CLIENT_ID is required when running npm run register manually. Runtime auto-registration does not require it.');
  }
  const rest=new REST({version:'10'}).setToken(env.discordToken);
  if(env.discordGuildId){
    await rest.put(Routes.applicationGuildCommands(env.discordClientId,env.discordGuildId),{body:commands});
    console.log(`Registered ${commands.length} guild commands.`);
  }else{
    await rest.put(Routes.applicationCommands(env.discordClientId),{body:commands});
    console.log(`Registered ${commands.length} global commands.`);
  }
}

main().catch(e=>{console.error(e);process.exitCode=1;});

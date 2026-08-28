import { SettingsRepository } from '../repositories/settingsRepository.js';
import { hasTrustedRole } from '../core/permissions.js';
export class TrustedTeamService {
    settings;
    constructor(settings = new SettingsRepository()) {
        this.settings = settings;
    }
    async isTrusted(member) {
        if (member.id === member.guild.ownerId)
            return true;
        const identities = await this.settings.getIdentityRoles(member.guild.id);
        if (hasTrustedRole(member.roles.cache.keys(), identities.FOUNDER))
            return true;
        const trusted = await this.settings.getTrustedRoles(member.guild.id);
        return hasTrustedRole(member.roles.cache.keys(), trusted);
    }
    async identity(member) {
        if (member.user.bot)
            return 'BOT';
        if (member.id === member.guild.ownerId)
            return 'FOUNDER';
        const roles = await this.settings.getIdentityRoles(member.guild.id);
        const memberRoles = member.roles.cache.keys();
        if (hasTrustedRole(memberRoles, roles.FOUNDER))
            return 'FOUNDER';
        if (hasTrustedRole(member.roles.cache.keys(), roles.TEAM))
            return 'TEAM';
        // Trusted authority is always treated as team identity, but a TEAM identity role does
        // not automatically grant trusted/official authority.
        if (await this.isTrusted(member))
            return 'TEAM';
        if (hasTrustedRole(member.roles.cache.keys(), roles.BOT))
            return 'BOT';
        if (hasTrustedRole(member.roles.cache.keys(), roles.COMMUNITY))
            return 'COMMUNITY';
        return 'COMMUNITY';
    }
    async classify(member) {
        const identity = await this.identity(member);
        if (identity === 'BOT')
            return 'BOT';
        return identity === 'FOUNDER' || identity === 'TEAM' ? 'TEAM' : 'COMMUNITY';
    }
}

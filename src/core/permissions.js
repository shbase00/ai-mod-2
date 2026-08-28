export function hasTrustedRole(memberRoleIds, trustedRoleIds) {
    const trusted = new Set(trustedRoleIds);
    for (const roleId of memberRoleIds)
        if (trusted.has(roleId))
            return true;
    return false;
}
export function canBootstrap(userId, guildOwnerId, bootstrapOwnerId) {
    return userId === guildOwnerId || (!!bootstrapOwnerId && userId === bootstrapOwnerId);
}

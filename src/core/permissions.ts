export function hasTrustedRole(memberRoleIds: Iterable<string>, trustedRoleIds: Iterable<string>): boolean {
  const trusted = new Set(trustedRoleIds);
  for (const roleId of memberRoleIds) if (trusted.has(roleId)) return true;
  return false;
}

export function canBootstrap(userId: string, guildOwnerId: string, bootstrapOwnerId?: string): boolean {
  return userId === guildOwnerId || (!!bootstrapOwnerId && userId === bootstrapOwnerId);
}

export interface ActivityInputs {
  messages: number;
  replies: number;
  reactionsReceived: number;
  reactionsGiven: number;
  meaningfulMessages: number;
  spamLikeMessages: number;
  helpfulInteractions: number;
  inviteJoins: number;
}

export function calculateActivityScore(x: ActivityInputs): number {
  const score =
    Math.min(x.messages, 80) * 0.18 +
    Math.min(x.replies, 40) * 0.55 +
    Math.min(x.reactionsReceived, 80) * 0.12 +
    Math.min(x.reactionsGiven, 60) * 0.08 +
    Math.min(x.meaningfulMessages, 50) * 0.7 +
    Math.min(x.helpfulInteractions, 30) * 1.25 +
    Math.min(x.inviteJoins, 20) * 2.5 -
    Math.min(x.spamLikeMessages, 50) * 0.8;
  return Math.max(0, Math.round(score * 100) / 100);
}

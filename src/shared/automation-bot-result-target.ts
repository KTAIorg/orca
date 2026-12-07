/**
 * A channel goes through the bot's Slack app; a Linear issue through Orca's Linear app. channel and
 * linearIssue keep the id or key (C0123ABCD, ENG-123) older clients read and save back; where the
 * host's Orca Cloud takes refs, ref (slack:T1:C1, linear:<org>:<issueId>) is where it posts, and label
 * what people see. 'thread' answers in the Slack thread, pull request or issue the event happened on.
 */
type ResultPlace = { ref?: string; label?: string }
export type AutomationBotResultsTo =
  | 'chat'
  | ({ channel: string } & ResultPlace)
  | ({ linearIssue: string } & ResultPlace)
  | 'none'
  | 'thread'

/** The channel or Linear issue a result posts to, by its label where the host saved it as a ref. */
export function botResultsPlace(resultsTo: Extract<AutomationBotResultsTo, object>): string {
  return resultsTo.label ?? ('channel' in resultsTo ? resultsTo.channel : resultsTo.linearIssue)
}

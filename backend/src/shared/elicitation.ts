/**
 * An MCP server asking the person for input (`elicitation/create`). The CLI hands it to the host as a
 * `control_request{subtype:"elicitation"}` and waits for the answer, so a host that stays silent leaves the turn
 * running forever (#810). See docs/principle-exceptions/810-mcp-elicitation.md.
 */

/** The three answers MCP knows. Member name = wire value. */
export enum ElicitationAction {
  accept = 'accept',
  decline = 'decline',
  cancel = 'cancel',
}

/** The `control_request` subtypes this app answers. Any other one is refused at once, so the CLI never waits on it. */
export const ANSWERED_CONTROL_REQUEST_SUBTYPES: readonly string[] = ['can_use_tool', 'elicitation'];

// Tools the office itself offers to its agents, as an in-process MCP server named
// "office". An agent only gets the ones its agent.json names (mcp__office__<tool>).
export const OFFICE_TOOL_PREFIX = 'mcp__office__';

/** The office tools this agent's manifest allows (or asks for). */
export function officeToolsFor(agent, tools) {
  const named = new Set([...agent.tools.allow, ...agent.tools.ask]);
  return tools.filter((t) => named.has(OFFICE_TOOL_PREFIX + t.name));
}

/**
 * @param {object} sdk the Claude Agent SDK module
 * @param {Array<{name, description, schema, run}>} tools `run(args, { agent })` returns plain data
 * @returns {object|undefined} value for the SDK's `mcpServers` option
 */
export function officeMcpServers(sdk, agent, tools) {
  const mine = officeToolsFor(agent, tools);
  if (!mine.length) return undefined;
  return {
    office: sdk.createSdkMcpServer({
      name: 'office',
      tools: mine.map((t) => sdk.tool(t.name, t.description, t.schema, async (args) => {
        try {
          return { content: [{ type: 'text', text: JSON.stringify(await t.run(args, { agent })) }] };
        } catch (err) {
          return { isError: true, content: [{ type: 'text', text: err.message }] };
        }
      })),
    }),
  };
}

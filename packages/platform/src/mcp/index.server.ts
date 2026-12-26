// @lifewright/platform/mcp: an app's MCP server (the transport, the tool kit). Its tools and instructions
// are the app's (src/server/mcp/); the in-memory test client is in @lifewright/platform/testing.

export {
	createToolKit,
	DELETE,
	type McpTool,
	READ,
	type Shape,
	type ToolContext,
	WRITE,
} from "./define";
export { createMcpServer, type McpServerLike } from "./server.server";

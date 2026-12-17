import {listThemeTools,callThemeTool} from './theme-tools.js';
import type { Tool } from './types.js';
import { readChatContextTool } from './chats/read-chat-context.js';
import { searchChatHistoryTool } from './chats/search-chat-history.js';
import { generateImageTool } from './images/generate-image.js';
import { describeImageTool } from './images/describe-image.js';
import { searchColdMemoryTool } from './memory/search-cold-memory.js';
import { readMemoryTool } from './memory/read-memory.js';
import { readWebpageTool } from './web/read-webpage.js';
import { searchWebTool } from './web/search-web.js';
import { newspaperIssueContentsTool, newspapersListTool, readNewspaperItemTool } from './newspapers.js';
import {getWidgetDocsTool, suggestWidgetTool} from './widgets.js';
import { getTaskResultTool } from './task-result.js';
import { inspectUiTool } from './inspect-ui.js';
import { getThemeDocsTool, getShellDocsTool, suggestAppearanceTool, suggestShellTool } from './appearance.js';

export {
  readChatContextTool,
  searchChatHistoryTool,
  generateImageTool,
  describeImageTool,
  searchColdMemoryTool,
  readMemoryTool,
  readWebpageTool,
  searchWebTool,
};

export const toolRegistry: Readonly<Record<string, Tool>> = {
  search_web: searchWebTool,
  read_webpage: readWebpageTool,
  search_cold_memory: searchColdMemoryTool,
  read_memory: readMemoryTool,
  search_chat_history: searchChatHistoryTool,
  read_chat_context: readChatContextTool,
  generate_image: generateImageTool,
  describe_image: describeImageTool,
  newspapers_list: newspapersListTool,
  newspaper_issue_contents: newspaperIssueContentsTool,
  read_newspaper_item: readNewspaperItemTool,
  list_theme_tools:listThemeTools,
  call_theme_tool:callThemeTool,
  get_theme_docs: getThemeDocsTool,
  get_shell_docs: getShellDocsTool,
  suggest_shell: suggestShellTool,
  get_widget_docs:getWidgetDocsTool,
  inspect_ui: inspectUiTool,
  suggest_widget: suggestWidgetTool,
  get_task_result: getTaskResultTool,
  suggest_appearance: suggestAppearanceTool,
};

// Desktop tools share dispatch with server tools but are advertised only when Desktop is available.
const desktopTools = [inspectUiTool, getWidgetDocsTool, suggestWidgetTool, getThemeDocsTool, suggestAppearanceTool,
  getShellDocsTool, suggestShellTool, listThemeTools, callThemeTool];
export const desktopToolDefinitions = desktopTools.map(tool => tool.definition);
export const modularToolDefinitions = Object.values(toolRegistry)
  .filter(tool => !desktopTools.includes(tool))
  .map(tool => tool.definition);

export const getModularTool = (name: string): Tool | undefined => toolRegistry[name];

export const RUNTIME_TOOLS_GUIDE = `# Shared Chatter tool API
Tools use Chatter's EXISTING catalog, argument schemas, execution and confirmations. No service adapters or per-tool SDK registration are needed. useToolCatalog() returns {data:{tools},loading,error,refresh,stop}; each entry contains function.name/description/parameters. chatter.tools.list() reads the same live catalog. Inspect the returned schema; do not guess argument names.

useTool(name) returns {run(args),data,running,error,stop}; run resolves {ok:true,value} or {ok:false,error}. chatter.tools.call(name,args,key?) and chatter.tools.cancel(key) are the imperative equivalents. useToolResource(name,args,{intervalMs?,enabled?}) adds non-overlapping refresh, visibility pause and cancellation. Poll only operations whose repeated effects the user wants; a resource hook does not make an action read-only. useRuntimeAction/useRuntimeResource are aliases using the same API.

Calls use the same user feature flags and per-tool confirmations as chat. There is NO extra widget access prompt or separate grant registry. A tool that normally runs without confirmation does so here too; tools requiring confirmation still use the existing cards/approval settings. Disabled tools are absent from the live catalog and rejected on invocation. Credentials remain in the authenticated host, never in widget source.

Example: useToolResource('get_smart_devices',{device_id:id},{enabled:!!id,intervalMs:60000}); useTool('control_smart_home').run({device_id:id,action:'on'}). These are the SAME arguments/results as chat tools. Tool results may be JSON objects, arrays or plain strings; render them honestly. Image tools return {result,images,directImages} when their existing media side channels contain images; result is the original tool result. Other results are returned unchanged. Some tools inherently invoke a model or need an explicit chat context; ordinary service tools do not invoke a model just to dispatch.

useClock(intervalMs=1000) returns Date locally. useWidget() returns instanceId/projectId/layout {placement,width,height}; use this or CSS media queries to adapt the content to a short dock. The host owns all geometry; do not draw your own outer window. useThemeStorage(key,initial) is persistent JSON, separately scoped to EACH widget instance and account.

`;

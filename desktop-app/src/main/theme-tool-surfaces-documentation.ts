export const TOOL_SURFACES_GUIDE = `# Tool catalog, instances and native content slots

Start with useTools() from @chatter/ui. This is the UI tool catalog (not AI workLog/tool calls).
The same registry supplies the ordinary tools panel, detached native windows, shells and widgets.
Read tool-surfaces-sdk.d.ts and tool-surfaces-types.d.ts for types. Optional working example:
examples/tools/ToolDesktop.tsx with ToolFrame.tsx and global.css. The example uses SortableList
to arrange live tool windows. Only their order is saved. Opening a tool still takes a user gesture.

## Catalog and lifecycle

useTools() returns catalog, instances, scopeId, ready and open/close/minimize/restore/focus.
Catalog items have id/title/description/icon, context ('account'|'chat'), available, embedded and
multiple. Titles/descriptions use the app language. Every current tool has multiple:false: opening
it again restores/focuses its existing instance, not a second browser session or cloned notebook.
Do not fabricate unsupported kinds or multiple-instance support. Opening media tools requires a chat;
theme instances retain that chatId as you navigate, while the native panel keeps its existing behavior.

open(id,{presentation?}) requires a real click/key event and returns a request-sent boolean.
The default is 'theme' for embedded-capable tools and 'external' otherwise. 'native' opens the
existing native panel; 'external' reuses the existing detached-tool window mechanism. YouTube
Music also supports embedded slots, with its own live page independent of the regular browser.
Read catalog.embedded; native/external presentation remains available when explicitly requested.

instances have id, toolId, chatId, presentation, minimized and order. Theme windows are ordered
back-to-front by order; use it for your CSS z-index. A minimized theme instance remains alive
and must be reachable through your own taskbar/list to restore it. close releases the native
content host; closing is separate from saving or deleting a note. Account changes release hosts.
Native panel/external instances can be closed/focused; minimize() applies to theme instances.

useToolWindow(id) supplies instance, tool, bound lifecycle actions and frameProps. Spread
frameProps onto your own outer window/panel. It registers the rectangle and pointer focus so
native contents respect other foreground windows. Do not hard-code a Windows-like design:
a sidebar, tab, chat card and floating window all use exactly the same instance and API.

## Mounting existing contents

Use useToolViewport(id,{enabled?:boolean}) and attach ref to a nonzero-sized DIV. It returns
ref, instance, ready, error and covered. ToolViewport is an optional DIV helper using that hook;
its HTML attributes/style/classes/children are yours. It does not provide a window, toolbar,
loading indicator or layout. Give every content slot explicit usable width/height via CSS.
Mount at most one live slot per singleton instance in your surface. The desktop displays one
viewport per tool per window: a visible shell slot takes priority, otherwise the first available
widget slot is shown. Competing slots report tool_slot_busy. Moving/resizing/hiding the same slot keeps
the native component and browser page alive. Unmounting a slot hides it; close() releases it.

const tools=useTools();
<button onClick={()=>tools.open('notebook')}>Notebook</button>
<button onClick={()=>tools.open('browser')}>Browser</button>
// Somewhere in the theme's own markup:
const window=useToolWindow('notebook');
<section {...window.frameProps} style={{zIndex:window.instance?.order}}>
 <MyTitleBar onClose={window.close} onMinimize={window.minimize}/>
 <ToolViewport id="notebook" style={{height:400}}/>
</section>

The host reuses ToolWindowApp/ToolContent for native contents, including the existing notebook
service, permissions, limits and controls. The browser reuses its existing live ChatterBrowser;
placement changes do not reload the page/history. Theme code never receives electronAPI,
credentials, an iframe with app privileges or arbitrary URLs/JS execution in the trusted view.
Native tool data and pixels are separate from the isolated theme DOM.

## Geometry, menus and visibility

Slots follow scroll/resize/zoom and clip to overflow ancestors, the owning viewport and host bounds.
They hide with their shell or widget and return when its slot is visible again. The app
owns native stacking/focus; CSS z-index alone cannot put DOM over Electron child views.

Spread frameProps on each outer tool frame. Mark your own other overlays with
 data-chatter-tool-overlay (for example an open dropdown/context menu). Modal role=dialog with
aria-modal=true and role=menu are recognized too. Covered native slots suspend visibility while
retaining state so overlays remain clickable; use covered to draw a theme-owned placeholder if
needed. Native contents are rectangular and cannot inherit your CSS filters, 3D transforms,
clip-path, text styling or animations. Style the frame freely. During a drag/complex transform
pass enabled:false to hide native contents, then restore them at the final rectangle.
SortableList does this automatically for enclosed tool viewports while sorting. Honor
prefers-reduced-motion. Do not promise arbitrary native compositing/shaped clipping.

## Scope of this stage

The catalog/lifecycle applies to every listed tool. Embedded contents are existing native UI;
the theme owns their surrounding interface. This is not yet a headless notebook/map/tasks API.
A future custom renderer will use the same instance/lifecycle and dedicated data controllers;
we do not force a native component as the final customization model. Multiplayer chat rooms and
independent simultaneous conversation runtimes are separate capabilities, not implied by tools.

HTML themes read state.tools and call chatter.openTool/closeTool/minimizeTool/restoreTool/focusTool.
For their own mount lifecycle they may call placeToolSurface({scopeId:state.tools.scopeId,id,bounds,clip,visible}) with CSS-pixel
rectangles relative to the isolated theme viewport, and subscribeToolSurfaces/getToolSurface.
The React hook handles those details automatically. Geometry is host-validated; it does not grant
permission to open an unlisted tool or create unbounded trusted views.
`;
export const TOOL_SURFACES_EXAMPLES: Record<string, string> = {
  'ToolDesktop.tsx': `import React from 'react';
import {Button,SortableList,useTools,useThemeStorage,type ToolKind} from '@chatter/ui';
import ToolFrame from './ToolFrame';
import './global.css';

export default function ToolDesktop(){
  const tools=useTools();
  const [order,setOrder,storage]=useThemeStorage<string[]>('tools.order',[]);
  const title=(id:ToolKind)=>tools.catalog.find(tool=>tool.id===id)?.title??id;
  const windows=tools.instances.filter(item=>item.presentation==='theme');
  const rank=(id:string)=>order.includes(id)?order.indexOf(id):order.length;
  const visible=windows.filter(item=>!item.minimized).sort((a,b)=>rank(a.id)-rank(b.id));
  return <section className="tool-desktop">
    <nav className="tool-launcher">{tools.catalog.map(tool=>
      <Button key={tool.id} disabled={!tool.available} onClick={()=>tools.open(tool.id)}>{tool.title}</Button>)}</nav>
    <nav className="tool-taskbar">{windows.filter(item=>item.minimized).map(item=>
      <Button key={item.id} onClick={()=>tools.restore(item.id)}>{title(item.toolId)}</Button>)}</nav>
    {visible.length>0&&<SortableList className="tool-workspace" layout="grid"
      items={visible} getKey={item=>item.id} handleLabel={item=>'Move '+title(item.toolId)}
      renderItem={item=><ToolFrame id={item.id}/>}
      onReorder={items=>setOrder(items.map(item=>item.id))}/>}
    {storage.error&&<p role="status">Could not save this layout.</p>}
  </section>;
}
`,
  'ToolFrame.tsx': `import React from 'react';
import {useToolWindow,useToolViewport,type ToolKind} from '@chatter/ui';
export default function ToolFrame({id}:{id:ToolKind}){const window=useToolWindow(id),slot=useToolViewport(id);return <section {...window.frameProps} className="tool-frame" hidden={window.instance?.minimized} style={{zIndex:window.instance?.order}}>
 <header><strong>{window.tool?.title}</strong><button onClick={window.minimize} aria-label="Minimize">_</button><button onClick={window.close} aria-label="Close">×</button></header>
 <div ref={slot.ref} className="tool-slot">{slot.error&&<p role="alert">{slot.error}</p>}</div>
 </section>;}
`,
  'global.css': `.tool-desktop{--tool-bg:var(--bg-primary,#101722);--tool-text:var(--text-primary,#e4ebf3);--tool-line:var(--border-light,#445566);--tool-font:system-ui,sans-serif;--tool-size:14px;background:var(--tool-bg);color:var(--tool-text);font:var(--tool-size) var(--tool-font);min-height:100vh;padding:16px;box-sizing:border-box}
.tool-launcher,.tool-taskbar{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px}
.tool-desktop button{font:inherit;color:inherit;background:var(--tool-bg);border:1px solid var(--tool-line);border-radius:8px;padding:6px 10px;cursor:pointer}
.tool-desktop .tool-workspace{grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:16px;align-items:start}
.tool-workspace .chatter-sortable__item{align-items:flex-start}
.tool-workspace .chatter-sortable__handle{cursor:grab}
.tool-frame{position:relative;border:1px solid var(--tool-line);border-radius:10px;overflow:hidden;background:var(--tool-bg);min-width:0}
.tool-frame[hidden]{display:none}.tool-frame header{display:flex;align-items:center;gap:8px;padding:8px}.tool-frame strong{flex:1}.tool-slot{height:480px;min-height:200px;position:relative}
`,
};

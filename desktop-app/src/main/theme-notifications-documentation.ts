export const THEME_NOTIFICATIONS_GUIDE=`# Internal notifications

useNotifications from @chatter/ui exposes the existing application's Sonner queue without markup.
const notifications=useNotifications();
return <aside aria-live="polite">{notifications.items.map(n=><article key={n.id}>
  <strong>{n.title}</strong><p>{n.description}</p>
  {n.actions.map(a=><button key={a.id} onClick={a.run}>{a.label}</button>)}
  {n.dismissible&&<button onClick={n.dismiss}>Close</button>}
</article>)}</aside>;

The theme owns position, typography, colors, icons and animations. No notification component is
required. Keep this hook mounted and render ALL items when owning the queue. Multiple consumers
share one subscription; useNotifications({render:false}) reads without hiding the native renderer.
Unmounting the last owner, hiding/failing the shell or switching back restores native Sonner.
Notifications containing arbitrary React JSX use native rendering rather than losing rich content.

Each item has id, revision, type (normal/success/info/warning/error/loading), title, description,
dismissible, duration (milliseconds or null for persistent), actions and dismiss(). Each action has
id, label and run(). The controller also exposes dismiss(id) and run(id,actionId). Sonner remains
responsible for expiration/loading/promise updates; do not add a competing automatic expiry timer.
Call action.run() directly from a genuine user click. Boolean results mean bridge acceptance;
callbacks and host state remain authoritative. Updated/expired notifications and account/server
changes invalidate old callbacks. Never place callbacks, HTML or executable code in notification data.

HTML: subscribe(listener,{notifications:true}) claims rendering; state.notifications contains the
same serializable queue. chatter.notificationAction(id,revision,'dismiss'|'action'|'cancel') invokes
an available operation. Passive state subscriptions do not claim ownership.

This covers internal app notifications only. Desktop OS notifications, desktop confirmation popups
and confirmation cards are separate; use docs/confirmations.md for the latter.
`;

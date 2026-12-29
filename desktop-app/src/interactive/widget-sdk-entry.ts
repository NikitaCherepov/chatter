// Instantiated once per widget by the build-time factory. Existing SDK stores
// and the existing preload contract remain independent without extra renderers.
import "../main/appearance-shell-preload";
export * from "./chatter-ui";
export { WidgetReplica } from "./widget-definition";
export { installThemeEffectsRuntime } from "./effects-sdk";

import { modeBackground } from './appearance-schema';
import type { AppearanceProfile } from './appearance-schema';
import type { AppearanceProject } from './appearance-project';
import { isAppearanceAssetURL } from './appearance-project';
import type { InteractiveInput } from './interactive-types';
import { appearanceColors, materialColors } from './appearance-colors';
import { demoChat } from './theme-thumbnail-demo';

export type ThemeThumbnailMode = 'light' | 'dark';

function palettePreview(profile: AppearanceProfile, mode: ThemeThumbnailMode): AppearanceProject {
  const bg = modeBackground(profile, mode);
  const asset = bg.type === 'image' && isAppearanceAssetURL(bg.image) ? 'assets/background.' + bg.image.split('.').at(-1) : null;
  const assets: Record<string, string> = asset ? { [asset]: bg.image } : {};
  const colors = appearanceColors(profile, mode, () => asset ? '/_asset/' + asset : '', 'body', url => {
    const file = 'assets/' + new URL(url).pathname.slice(1);
    assets[file] = url;
    return '/_asset/' + file;
  });
  const palette = profile[mode];
  const panel = profile.materials?.panels && materialColors(palette, profile.materials.panels, palette.surface ?? colors.panel['--bg-secondary']);
  const composer = profile.materials?.composer && materialColors(palette, profile.materials.composer, palette.surface ?? colors.panel['--bg-input']);
  const font = (name: string) => colors.fontFamily(name).replace(/[<>]/g, '');
  const { typography, geometry } = profile;
  const html = `<style>
body{display:grid;grid-template-columns:220px 1fr;height:100vh;min-height:0;background-color:${colors.chat['--bg-secondary']};background-image:${colors.background};background-size:cover;background-position:${bg.position};color:${colors.chat['--text-body']};font:${typography.uiSize}px/${typography.lineHeight} ${font(typography.uiFont)},system-ui,sans-serif}
aside,header{background:${panel?.fill ?? colors.panel['--bg-secondary']};backdrop-filter:${panel?.filter ?? 'none'};color:${panel?.tokens['--text-body'] ?? colors.panel['--text-body']};padding:20px;border:1px solid ${panel?.border ?? colors.panel['--border-light']}}
aside{display:flex;flex-direction:column;gap:14px}
aside strong{font-size:1.3em} aside span{padding:10px;border-radius:${geometry.radius}px}aside span:first-of-type{background:${colors.panel['--bg-input']};font-weight:600}
main{display:flex;flex-direction:column;min-width:0} header{font-weight:600} article{margin:18px 22px 4px;max-width:84%;font:${typography.messageSize}px/${typography.lineHeight} ${font(typography.messageFont)},system-ui,sans-serif}article.user{align-self:flex-end}article p{margin:5px 0;background:${colors.chat['--bg-bubble']};padding:${12*geometry.density}px 16px;border-radius:${geometry.radius}px}small{opacity:.75}
footer{margin:auto 20px 20px;padding:15px 20px;display:flex;align-items:center;justify-content:space-between;border:1px solid ${composer?.border ?? colors.chat['--border-input']};border-radius:${composer?.radius ?? geometry.radius}px;background:${composer?.fill ?? colors.chat['--bg-input']};backdrop-filter:${composer?.filter ?? 'none'};color:${composer?.tokens['--text-body'] ?? colors.chat['--text-muted']}}footer b{background:${palette.accent};color:${colors.chat['--accent-contrast']};border-radius:${geometry.radius}px;padding:5px 10px}
${colors.css}
</style><aside data-appearance-part="sidebar"><strong>Chatter</strong>${demoChat.titles.map((title, i) =>
    `<span data-appearance-part="chat-item"${i ? '' : ' data-appearance-active'}><bdi data-appearance-part="chat-title">${title}</bdi></span>`).join('')}</aside>
<main><header data-appearance-part="chat-header">${demoChat.titles[0]}</header>
<article class="user"><small data-appearance-part="message-name">${demoChat.user}</small><p data-appearance-part="message-user">${demoChat.question}</p></article>
<article><small data-appearance-part="message-name">Chatter</small><p data-appearance-part="message-assistant">${demoChat.reply}</p></article>
<footer data-appearance-part="composer"><span data-appearance-part="composer-input">${demoChat.placeholder}</span><b data-appearance-part="send-button">↑</b></footer></main>`;
  return { entry: 'index.html', files: { 'index.html': html }, ...(Object.keys(assets).length && { assets }) };
}

export function thumbnailPreviewInput(profile: AppearanceProfile, mode: ThemeThumbnailMode): InteractiveInput & {project:AppearanceProject} {
  const shell = profile.shell;
  const project = shell ? { entry: shell.entry, files: shell.files, ...(shell.assets && { assets: shell.assets }) } : palettePreview(profile, mode);
  return { language: shell?.language ?? 'html', dark: mode === 'dark', source: '', errorLabel: 'Preview unavailable',
    project, bridge: 'appearance-chat-list-v1', sample: true, galleryOnly: true };
}
